interface ConfluenceUserSummary {
  accountId: string;
  displayName?: string;
  publicName?: string;
  accountStatus?: string;
  /** 'app' for an app account. */
  accountType?: string;
}

/** Confluence bulk profile lookup, shared by version history, diagram authors and space admins. */
export async function fetchUsersByAccountId(
  api: { request(url: string, method: string, data: {accountIds: string[]}): Promise<{results?: ConfluenceUserSummary[]}> },
  accountIds: string[],
): Promise<Map<string, ConfluenceUserSummary>> {
  if (!accountIds.length) return new Map();
  const response = await api.request('/api/v2/users-bulk', 'POST', { accountIds });
  return new Map((response?.results || []).map(user => [user.accountId, user]));
}
