import type { DiscoveryState, Job, Profile, Workspace } from './types';

export const emptyDiscovery: DiscoveryState = { items: [] };

export const emptyProfile: Profile = {
  name: '', englishName: '', role: '', target: '', summary: '', email: '', phone: '', birthDate: '', location: '', address: '',
  employmentType: '', desiredLocation: '', salary: '', availableDate: '', github: '', portfolio: '', blog: '', linkedin: '',
  education: '', period: '', links: [], skills: [], educations: [], experiences: [], projects: [], certifications: [], languages: [], awards: [], activities: [], militaryServices: []
};

export const emptyWorkspace: Workspace = {
  preferences: { scoring: 'off', stages: 'simple' },
  profile: emptyProfile,
  stories: [], jobs: [], applications: [], archivedApplications: [], tasks: [], docs: [], interviews: [], attachments: [],
  careerVaultVersion: 1, careerSources: [], careerFacts: []
  ,consultations: [], vaultNotes: [], discovery: emptyDiscovery, watchCompanies: [], watchSeenAt: ''
};

function array<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

export function normalizeProfile(value: Partial<Profile> | undefined): Profile {
  const profile: Profile = {
    ...emptyProfile,
    ...value,
    links: array<string>(value?.links),
    skills: array<string>(value?.skills),
    educations: array(value?.educations),
    experiences: array(value?.experiences),
    projects: array(value?.projects),
    certifications: array(value?.certifications),
    languages: array(value?.languages),
    awards: array(value?.awards),
    activities: array(value?.activities),
    militaryServices: array(value?.militaryServices)
  };
  if (!profile.github && profile.links[0]) profile.github = profile.links[0];
  if (!profile.portfolio && profile.links[1]) profile.portfolio = profile.links[1];
  (['github', 'portfolio', 'blog', 'linkedin'] as const).forEach((key) => {
    if (profile[key] && !/^https?:\/\//i.test(profile[key])) profile[key] = `https://${profile[key]}`;
  });
  if (!profile.educations.length && profile.education) {
    profile.educations = [{ school: profile.education, major: '', degree: '', status: '', startDate: '', endDate: '', gpa: '', description: profile.period }];
  }
  return profile;
}

export function normalizeWorkspace(value: Partial<Workspace> | undefined): Workspace {
  return {
    // Workspaces created before presets keep their scoring and stage choices.
    preferences: value?.preferences ?? { scoring: 'junior', stages: 'korean' },
    profile: normalizeProfile(value?.profile),
    stories: array(value?.stories),
    // 예전 공고에서 빠진 값은 화면에서만 보완합니다. 원래 기록은 바꾸지 않습니다.
    jobs: array<Job>(value?.jobs).map(job => ({
      ...job,
      company: typeof job.company === 'string' ? job.company : '',
      role: typeof job.role === 'string' ? job.role : '',
      skills: array<string>(job.skills)
    })),
    applications: array(value?.applications),
    archivedApplications: array(value?.archivedApplications),
    tasks: array(value?.tasks),
    docs: array(value?.docs),
    interviews: array(value?.interviews),
    attachments: array(value?.attachments),
    careerVaultVersion: Number(value?.careerVaultVersion || 1),
    careerSources: array(value?.careerSources),
    careerFacts: array(value?.careerFacts)
    ,consultations: array(value?.consultations), vaultNotes: array(value?.vaultNotes),
    discovery: { items: array(value?.discovery?.items) },
    watchCompanies: array(value?.watchCompanies), watchSeenAt: typeof value?.watchSeenAt === 'string' ? value.watchSeenAt : ''
  };
}
