import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, ApplicationConflict, DecisionConflict, UnconfirmedApplication } from '../api';
import { emptyWorkspace, normalizeWorkspace } from '../defaults';
import type { Application, User, Workspace } from '../types';

type MutationOptions = { refresh?: boolean; onError?: (message: string) => void };
export type Mutation = <T>(label: string, action: () => Promise<T>, options?: MutationOptions) => Promise<T>;

const skippedMessage = ' 그 뒤에 누른 변경은 보내지 않았습니다.';
const logoutWaitMs = 10_000;

function warnBeforeLeave(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

function newSession(leaving = false) {
  return { pending: new Map<string, Promise<Application>>(), leaving };
}

export function useFolio() {
  const [health, setHealth] = useState<Awaited<ReturnType<typeof api.health>>>();
  const [user, setUser] = useState<User | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>(emptyWorkspace);
  const [loading, setLoading] = useState(true);
  const [syncState, setSyncState] = useState('연결 중');
  const [error, setError] = useState('');
  const [refreshFailed, setRefreshFailed] = useState<'' | 'saved' | 'conflict' | 'unknown'>('');
  const [retrying, setRetrying] = useState(false);

  // 메뉴를 바꿔도 같은 탭의 저장 순서와 확인 결과를 유지합니다.
  const session = useRef(newSession());
  const [logoutMessage, setLogoutMessage] = useState('');
  const [check, setCheck] = useState<{ error: UnconfirmedApplication; skipped: boolean }>();
  const verified = check?.error.matches(workspace);
  const checkMessage = check && ((verified ? '최신 목록에서 요청한 내용을 확인했습니다. 다시 저장할 필요가 없습니다.'
    : '응답이 끊겨 저장 여부를 확인하지 못했습니다. 다시 저장하기 전에 최신 기록을 확인하세요.')
    + (check.skipped ? skippedMessage : ''));

  useEffect(() => () => window.removeEventListener('beforeunload', warnBeforeLeave), []);

  // 지원별로 마지막 요청만 추적합니다. 앞 요청이 실패하면 뒤 요청은 실행되지 않습니다.
  const enqueue = useCallback(async (item: Application, write: (current: Application) => Promise<Application>) => {
    const active = session.current;
    if (active.leaving) throw new Error('로그아웃 중입니다.');
    const { pending } = active;
    const previous = pending.get(item.id) ?? Promise.resolve(item);
    const next: Promise<Application> = previous.then(async current => {
      if (active !== session.current) throw new Error('로그아웃했습니다.');
      setCheck(last => last?.error.item.id === item.id ? undefined : last);
      try { return await write(current); }
      catch (error) {
        if (active !== session.current) throw error;
        const skipped = pending.get(item.id) !== next;
        if (error instanceof UnconfirmedApplication) setCheck({ error, skipped });
        else if (skipped) setError(text => (text || '지원 기록을 저장하지 못했습니다.') + skippedMessage);
        throw error;
      }
    });
    if (!pending.size) window.addEventListener('beforeunload', warnBeforeLeave);
    pending.set(item.id, next);
    try { return await next; }
    finally {
      if (pending.get(item.id) === next) pending.delete(item.id);
      if (active === session.current && !pending.size) window.removeEventListener('beforeunload', warnBeforeLeave);
    }
  }, []);

  const applicationWrites = {
    enqueue, pending: (id: string) => session.current.pending.get(id),
    unconfirmed: check?.error, verified, message: checkMessage, clearCheck: () => setCheck(undefined)
  };

  const refresh = useCallback(async () => {
    const active = session.current;
    const data = await api.bootstrap();
    if (active !== session.current) return;
    // 본문이 끊긴 200 응답으로 기존 목록을 비우지 않습니다.
    if (!Array.isArray(data?.applications)) throw new Error('지원 목록을 불러오지 못했습니다.');
    const latest = normalizeWorkspace(data);
    setWorkspace(latest);
    setRefreshFailed('');
    return latest;
  }, []);

  async function retryRefresh() {
    setRetrying(true);
    try {
      const latest = await refresh();
      setSyncState('목록 갱신 완료');
      return latest;
    } catch {
      setSyncState('목록을 불러오지 못했습니다.');
    } finally {
      setRetrying(false);
    }
  }

  useEffect(() => {
    let active = true;
    void api.health().then(value => { if (active) setHealth(value); }).catch(() => undefined);
    Promise.all([api.session(), api.bootstrap()])
      .then(([account, data]) => {
        if (!active) return;
        setUser(account);
        setWorkspace(normalizeWorkspace(data));
        setSyncState('서버 연결됨');
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (!(cause instanceof ApiError && cause.status === 401)) setError(cause instanceof Error ? cause.message : '서버에 연결하지 못했습니다.');
        setSyncState('로그인 필요');
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  const mutate: Mutation = useCallback(async <T,>(label: string, action: () => Promise<T>, options: MutationOptions = {}) => {
    const active = session.current;
    // 로그아웃을 선택한 뒤 도착한 목록이나 충돌 안내를 다음 화면에 남기지 않습니다.
    const refreshAfterWrite = async () => {
      const latest = await refresh().catch(() => undefined);
      if (active !== session.current) throw new Error('로그아웃했습니다.');
      return latest;
    };
    setError('');
    setSyncState(`${label} 중...`);
    try {
      const result = await action();
      if (active !== session.current) throw new Error('로그아웃했습니다.');
      // 저장 후 조회만 실패한 경우 같은 요청을 다시 보내지 않습니다.
      if (options.refresh !== false && !(await refreshAfterWrite())) {
        setRefreshFailed('saved');
        setSyncState('저장 완료 · 목록 갱신 필요');
        return result;
      }
      setSyncState(`${label} 완료`);
      return result;
    } catch (cause) {
      if (active !== session.current) throw cause;
      if (cause instanceof UnconfirmedApplication) {
        setSyncState('지원 기록 확인 중…');
        const latest = await refreshAfterWrite();
        if (!latest) setRefreshFailed('unknown');
        setSyncState(latest && cause.matches(latest) ? '저장 내용 확인 완료' : '저장 여부 확인 필요');
        throw cause;
      }
      if (cause instanceof DecisionConflict) {
        // The recommendation page or its open dialog shows the conflict inline.
        const latest = await refreshAfterWrite();
        setSyncState(latest ? '추천 공고 변경됨' : '추천 목록 새로고침 필요');
        throw cause;
      }
      if (cause instanceof ApplicationConflict) {
        // 충돌을 일으킨 쓰기는 재시도하지 않고, 열린 양식을 유지한 채 목록만 교체합니다.
        if (!(await refreshAfterWrite())) setRefreshFailed('conflict');
        (options.onError ?? setError)('지원 기록이 바뀌어 이번 요청을 중단했습니다. 최신 목록에서 전형을 확인하세요.');
        setSyncState('지원 기록 변경됨');
        throw cause;
      }
      const message = cause instanceof Error ? cause.message : `${label}에 실패했습니다.`;
      (options.onError ?? setError)(message);
      setSyncState(`${label} 실패`);
      throw cause;
    }
  }, [refresh]);

  async function logout() {
    const active = session.current;
    if (active.leaving) return;
    active.leaving = true;
    let timer: number | undefined;
    try {
      if (active.pending.size) {
        setLogoutMessage('지원 기록을 저장한 뒤 로그아웃합니다. 최대 10초 동안 기다립니다.');
        const settled = await Promise.race([
          Promise.allSettled(active.pending.values()),
          new Promise<undefined>(resolve => { timer = window.setTimeout(resolve, logoutWaitMs); })
        ]);
        if (!settled) {
          if (!window.confirm('10초 동안 저장을 마치지 못했습니다. 지금 로그아웃하면 대기 중인 변경은 보내지 않습니다. 로그아웃할까요?')) return;
        } else if (settled.some(result => result.status === 'rejected')) {
          if (!window.confirm('저장하지 못했거나 응답이 끊긴 지원 기록이 있습니다. 확인하려면 취소하세요. 로그아웃할까요?')) return;
        }
      }
      // 시간 제한 뒤에도 이전 요청의 응답이 올 수 있습니다. 뒤에 남은 쓰기는 이어 보내지 않습니다.
      setLogoutMessage('로그아웃 중입니다.');
      session.current = newSession(true);
      window.removeEventListener('beforeunload', warnBeforeLeave);
      await api.logout();
      setCheck(undefined);
      setRefreshFailed('');
      setError('');
      setUser(null);
      setWorkspace(emptyWorkspace);
    } catch {
      setError('로그아웃하지 못했습니다. 연결을 확인하고 다시 시도하세요.');
    } finally {
      window.clearTimeout(timer);
      session.current.leaving = false;
      setLogoutMessage('');
    }
  }

  async function deleteAccount() {
    await api.deleteAccount();
    setUser(null);
    setWorkspace(emptyWorkspace);
  }

  return { user, health, workspace, setWorkspace, loading, syncState, error, setError, refresh, refreshFailed, dismissRefresh: () => setRefreshFailed(''), retryRefresh, retrying, mutate, applicationWrites, logoutMessage, logout, deleteAccount };
}

export type ApplicationWrites = ReturnType<typeof useFolio>['applicationWrites'];
