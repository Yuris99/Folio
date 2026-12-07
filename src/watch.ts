import type { DiscoveredJob, Workspace } from './types';

// Pending postings from watched companies that arrived after the user last opened the watch list.
export function isNewWatchPosting(item: DiscoveredJob, seenAt: string) {
  return Boolean(item.watchAlert && !item.decision && !item.hidden && !item.closed && !item.suppressed && (!seenAt || (item.discoveredAt || '') > seenAt));
}
export const newWatchPostings = (workspace: Workspace, seenAt = workspace.watchSeenAt) => workspace.discovery.items.filter(item => isNewWatchPosting(item, seenAt));
