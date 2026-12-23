export interface DiagramEditor {
  accountId: string;
  /** Saves after the one that created the diagram. */
  edits: number;
  lastEditedAt?: string;
}

/** Account ids and dates only. Names are looked up when shown (services/authorNames.ts). */
export interface DiagramAttribution {
  customContentId: string;
  createdByAccountId?: string;
  lastUpdatedByAccountId?: string;
  createdAt?: string;
  /** Absent while the diagram has only the version that created it. */
  updatedAt?: string;
  /** Latest editor first. Absent when the response carried no version list. */
  editors?: DiagramEditor[];
  /** Confluence returns at most the latest 50 versions with a diagram. */
  olderEditsOmitted?: boolean;
}

type AttributionVersion = { number?: number; authorId?: string; createdAt?: string };

type AttributionCustomContent = {
  id: string | number;
  authorId?: string;
  createdAt?: string;
  version?: AttributionVersion;
  versions?: { results?: AttributionVersion[]; meta?: { hasMore?: boolean } };
};

function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function editorsFrom(versions: AttributionVersion[]): DiagramEditor[] {
  const editors = new Map<string, DiagramEditor>();
  for (const version of [...versions].sort((a, b) => (b.number ?? 0) - (a.number ?? 0))) {
    const accountId = nonBlank(version.authorId);
    if (!accountId || !version.number || version.number < 2) continue;
    const editor = editors.get(accountId);
    if (editor) editor.edits++;
    else editors.set(accountId, { accountId, edits: 1, lastEditedAt: nonBlank(version.createdAt) });
  }
  return [...editors.values()];
}

/**
 * Maps the V2 custom-content envelope into ephemeral viewer metadata. This
 * deliberately never touches Diagram: Diagram is persisted to Confluence.
 */
export function attributionFromCustomContent(
  content: AttributionCustomContent | undefined | null,
): DiagramAttribution | null {
  const customContentId = content?.id == null ? undefined : String(content.id).trim();
  if (!customContentId) return null;
  const createdByAccountId = nonBlank(content?.authorId);
  const lastUpdatedByAccountId = nonBlank(content?.version?.authorId);
  const createdAt = nonBlank(content?.createdAt);
  const updatedAt = (content?.version?.number ?? 0) > 1 ? nonBlank(content?.version?.createdAt) : undefined;
  const editors = editorsFrom(content?.versions?.results ?? []);
  return {
    customContentId,
    ...(createdByAccountId && { createdByAccountId }),
    ...(lastUpdatedByAccountId && { lastUpdatedByAccountId }),
    ...(createdAt && { createdAt }),
    ...(updatedAt && { updatedAt }),
    ...(editors.length > 0 && { editors }),
    ...(content?.versions?.meta?.hasMore && { olderEditsOmitted: true }),
  };
}
