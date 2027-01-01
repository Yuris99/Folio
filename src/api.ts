import type { DecisionPayload } from './applicationFlow';
import type { WatchCompany, PostingRecommendation, PostingCompanyInfo, PostingDetails, PostingFacts, Application, ApplicationPayload, Attachment, CareerSource, DiscoveredJob, DiscoveryStatus, Interview, Job, User, Workspace } from './types';

// 새 지원에서는 기존 공고의 마감과 URL을 유지하려고 두 필드를 생략할 수 있습니다.
type CreateApplicationPayload = Omit<ApplicationPayload, 'url' | 'deadline'> & Partial<Pick<ApplicationPayload, 'url' | 'deadline'>>;

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || '/api/v1';
const requestTimeoutMs = Number(import.meta.env.VITE_REQUEST_TIMEOUT_MS || 15000);

export class ApiError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export class ApplicationConflict extends ApiError {}
export class DecisionConflict extends ApiError {}

type ApplicationVersion = Pick<Application, 'id' | 'updatedAt'>;
function applicationPath(item: ApplicationVersion, suffix = '') {
  // 갱신 시각이 없는 첫 수정도 검사하도록 빈 문자열을 명시합니다.
  return `/applications/${item.id}${suffix}?expectedUpdatedAt=${encodeURIComponent(item.updatedAt || '')}`;
}

type AdvancePayload = { result?: '합격' | '불합격'; reason?: string; expectedStepId?: string };

export class UnconfirmedApplication extends Error {
  constructor(readonly item: ApplicationVersion, readonly changes: Partial<ApplicationPayload> & AdvancePayload) {
    super('지원 기록의 저장 응답을 받지 못했습니다.');
  }

  // 조회 결과로 화면 안내만 바꿉니다. 다른 탭의 수정 시각으로 쓰기를 재시도하지 않습니다.
  matches(workspace: Workspace) {
    const latest = workspace.applications.find(row => row.id === this.item.id);
    if (!latest || latest.updatedAt === this.item.updatedAt) return false;
    if (this.changes.expectedStepId) {
      return latest.processSteps?.some(step => step.id === this.changes.expectedStepId && step.status === '완료') ?? false;
    }
    const job = workspace.jobs.find(row => row.id === latest.jobId);
    const fields = { ...latest, ...job };
    const entries = Object.entries(this.changes);
    return entries.length > 0 && entries.every(([key, value]) =>
      JSON.stringify(fields[key as keyof typeof fields]) === JSON.stringify(value));
  }
}

async function request<T>(path: string, options: RequestInit = {}, timeoutMs = requestTimeoutMs): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${apiBaseUrl}${path}`, {
      credentials: 'include',
      ...options,
      headers: options.body ? { 'Content-Type': 'application/json', ...options.headers } : options.headers,
      signal: controller.signal
    });
    const body = response.status === 204 ? null : await response.json().catch(() => null) as { data?: T; message?: string } | null;
    if (response.status === 409 && path.startsWith('/applications/') && path.includes('?expectedUpdatedAt=')) {
      throw new ApplicationConflict(body?.message || '지원 기록이 바뀌었습니다.', 409, body);
    }
    if (response.status === 409 && path.startsWith('/discovery/postings/')) {
      throw new DecisionConflict(body?.message || '공고가 바뀌었습니다.', 409, body);
    }
    if (!response.ok) throw new ApiError(body?.message || '요청을 처리하지 못했습니다.', response.status, body);
    return (body?.data ?? body) as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new ApiError(
      options.method && options.method !== 'GET'
        ? '응답이 늦어 저장 여부를 확인하지 못했습니다. 다시 저장하기 전에 목록을 확인하세요.'
        : '서버 응답이 늦습니다. 잠시 후 다시 시도하세요.', 408);
    if (error instanceof TypeError) {
      throw new ApiError(options.method && options.method !== 'GET'
        ? '서버와 연결이 끊겨 저장 여부를 확인하지 못했습니다. 연결이 돌아오면 목록을 먼저 확인하세요.'
        : '서버에 연결하지 못했습니다. 인터넷 연결과 서버 상태를 확인하세요.', 0);
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

const json = (method: string, payload?: unknown): RequestInit => ({ method, body: payload === undefined ? undefined : JSON.stringify(payload) });

async function writeApplication<T extends Application | {application: Application}>(
  item: ApplicationVersion, changes: Partial<ApplicationPayload> & AdvancePayload, advance = false
) {
  try {
    const result = await request<T>(applicationPath(item, advance ? '/advance' : ''), json(advance ? 'POST' : 'PATCH', changes));
    // 응답 헤더 뒤에 본문만 끊긴 경우도 성공으로 처리하지 않습니다.
    if (result && typeof result === 'object') {
      if (advance && 'application' in result && result.application?.id === item.id && 'completed' in result && result.completed) return result;
      if (!advance && 'id' in result && result.id === item.id) return result;
    }
  } catch (error) {
    if (!(error instanceof ApiError) || ![0, 408, 502, 503, 504].includes(error.status)) throw error;
  }
  throw new UnconfirmedApplication(item, changes);
}

export const api = {
  career: () => request<import('./career/model').Snapshot>('/career-book'),
  saveCareer: (owner:string, revision:string, book:import('./career/model').Saved, share=false, deleted:string[]=[]) =>
    request<import('./career/model').Snapshot>('/career-book',json('PUT',{owner,revision,book,share,deleted})),
  savePreferences: (value: Workspace['preferences']) => request<Workspace['preferences']>('/preferences', json('PUT', value)),
  health: () => request<{ googleConfigured: boolean; demo: boolean }>('/health'),
  loginWithGoogle() {
    const returnTo = encodeURIComponent(window.location.href.split('#')[0]);
    window.location.assign(`${apiBaseUrl}/auth/google?returnTo=${returnTo}`);
  },
  session: () => request<User>('/auth/session'),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  bootstrap: () => request<Workspace>('/bootstrap'),
  discoveryStatus: () => request<DiscoveryStatus>('/discovery/status'),
  addDiscoveredJob: (payload: NewPostingPayload) => request<DiscoveredJob>('/discovery/postings', json('POST', { ...payload, manualRestore: true })),
  // Keep the collected identity as a tombstone so the next collection cannot revive it.
  deleteDiscoveredJob: (id: string) => request<void>(`/discovery/postings/${id}`, { method: 'DELETE' }),
  setDiscoveredJobTags: (id: string, tags: string[]) => request<DiscoveredJob>(`/discovery/postings/${id}`, json('PATCH', { tags })),
  restoreDiscoveredJob: (item: DiscoveredJob) => request<DiscoveredJob>(`/discovery/postings/${item.id}`,
    json('PATCH', { hidden: false, expectedDecidedAt: item.decision?.decidedAt || '' })),
  decideDiscoveredJob: (item: DiscoveredJob, payload: DecisionPayload) => request<{ posting: DiscoveredJob; job: Job | null; application: Application | null }>(
    `/discovery/postings/${item.id}/decision`, json('POST', { ...payload, expectedDecidedAt: item.decision?.decidedAt || '' })),
  createWatchCompany: (payload: WatchCompanyPayload) => request<WatchCompany>('/watch-companies', json('POST', payload)),
  updateWatchCompany: (id: string, payload: Partial<WatchCompanyPayload>) => request<WatchCompany>(`/watch-companies/${id}`, json('PATCH', payload)),
  deleteWatchCompany: (id: string) => request<void>(`/watch-companies/${id}`, { method: 'DELETE' }),
  markWatchSeen: () => request<{ watchSeenAt: string }>('/watch-companies/seen', { method: 'POST' }),
  calendarStatus: () => request<{ connected: boolean; lastSyncedAt: string; configured?: boolean }>('/calendar/status'),
  connectGoogleCalendar() {
    const url = new URL(window.location.href.split('#')[0]);
    url.searchParams.delete('calendar');
    window.location.assign(`${apiBaseUrl}/calendar/connect?returnTo=${encodeURIComponent(url.href)}`);
  },
  syncGoogleCalendar: () => request<{ created: number; updated: number; removed: number; failed: number; skipped: number; total: number; lastSyncedAt: string; failures: string[] }>('/calendar/sync', { method: 'POST' }, 60_000),
  disconnectGoogleCalendar: () => request<void>('/calendar/disconnect', { method: 'POST' }),
  exportUrl: () => `${apiBaseUrl}/account/export`,
  listAiKeys: () => request<AiKey[]>('/ai-keys'),
  createAiKey: (name: string) => request<AiKey & { token: string }>('/ai-keys', json('POST', { name })),
  revokeAiKey: (id: string) => request<void>(`/ai-keys/${id}`, { method: 'DELETE' }),
  // Folio MCP sits under the API prefix, so it follows the same proxy (Vercel → NAS) as the app.
  mcpUrl: () => `${new URL(apiBaseUrl, window.location.href).href.replace(/\/$/, '')}/mcp`,
  importCareerData: (payload: unknown) => request<{ workspace: Workspace; imported: { profileFields: number; profileItems: number; facts: number; skippedDuplicates: number } }>('/career-import', json('POST', payload)),
  importChatData: (payload: unknown) => request<{ workspace: Workspace; imported: { total: number; skippedDuplicates: number } }>('/chat-import', json('POST', payload)),
  deleteAccount: () => request<void>('/account', { method: 'DELETE' }),
  createCareerSource: (payload: Pick<CareerSource, 'name' | 'type' | 'attachmentId' | 'rawText'>) => request<CareerSource>('/career-sources', json('POST', payload)),
  deleteCareerSource: (id: string) => request<void>(`/career-sources/${id}`, { method: 'DELETE' }),
  createJob: (payload: Omit<Job, 'id'>) => request<Job>('/jobs', json('POST', payload)),
  jobDeletion: (id: string) => request<{ version: string; company: string; role: string; interests: number; archived: number; postings: number; documents: number; notes: boolean; analysis: boolean }>(`/jobs/${id}/deletion`),
  deleteJob: (id: string, version: string) => request<void>(`/jobs/${id}`, json('DELETE', { version })),
  updateJob: (id: string, payload: Partial<Job>) => request<Job>(`/jobs/${id}`, json('PATCH', payload)),
  async createApplication(payload: CreateApplicationPayload) {
    const options = json('POST', payload);
    if (!payload.documentResult) return request<Application>('/applications', options);
    // 구형 서버의 일반 POST는 서류 결과를 버리고 성공을 반환합니다. 이 경로에서만 저장합니다.
    try {
      const saved = await request<Application>('/applications/with-document-result', options);
      if (saved?.documentResult !== payload.documentResult) {
        throw new Error('서류 결과가 저장됐는지 확인할 수 없습니다. 다시 저장하기 전에 지원 목록을 확인하세요.');
      }
      return saved;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 405)) {
        throw new Error('서버 업데이트가 필요해 지원과 서류 결과를 저장하지 못했습니다. 업데이트 후 다시 저장하세요.');
      }
      throw error;
    }
  },
  updateApplication: (item: ApplicationVersion, payload: Partial<ApplicationPayload>) => writeApplication<Application>(item, payload),
  advanceApplication: (item: ApplicationVersion, payload: AdvancePayload = {}) => writeApplication<{ application: Application; completed: { name: string; result: string }; next: { name: string; date: string } | null }>(item, payload, true),
  restoreApplication: (id: string) => request<Application>(`/applications/${id}/restore`, { method: 'POST' }),
  deleteApplication: (id: string) => request<void>(`/applications/${id}`, { method: 'DELETE' }),
  createInterview: (payload: Omit<Interview, 'id'>) => request<Interview>('/interviews', json('POST', payload)),
  updateInterview: (id: string, payload: Partial<Interview>) => request<Interview>(`/interviews/${id}`, json('PATCH', payload)),
  deleteInterview: (id: string) => request<void>(`/interviews/${id}`, { method: 'DELETE' }),
  uploadFile: (payload: { name: string; type: string; data: string }) => request<Attachment>('/files', json('POST', payload)),
  renameFile: (id: string, name: string) => request<Attachment>(`/files/${id}`, json('PATCH', { name })),
  fileUrl: (id: string) => `${apiBaseUrl}/files/${id}`
};

export type WatchCompanyPayload = Pick<WatchCompany, 'name' | 'aliases' | 'roles' | 'careersUrl' | 'note'>;
export interface AiKey { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string }
export interface NewPostingPayload { company: string; title: string; url: string; description: string; location: string; experience: string; deadline: string; recommendation: PostingRecommendation; companyInfo?: PostingCompanyInfo; details?: PostingDetails; facts?: PostingFacts; tags?: string[] }
