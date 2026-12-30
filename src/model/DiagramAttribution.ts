export interface DiagramEditor {
  accountId: string;
  /** Saves after the one that created the diagram. */
  edits: number;
  lastEditedAt?: string;
}

/** Account ids and dates only. Names are looked up when shown (services/authorNames.ts). */
export interface DiagramAttribution {
  customContentId: string;
  /** The custom content version the viewer shows; diagram comment pins record it. */
  version?: number;
  createdByAccountId?: string;
  lastUpdatedByAccountId?: string;
  createdAt?: string;
  /** Absent while the diagram has only the version that created it. */
  updatedAt?: string;
}

type AttributionVersion = { number?: number; authorId?: string; createdAt?: string };

type AttributionCustomContent = {
  id: string | number;
  authorId?: string;
  createdAt?: string;
  version?: AttributionVersion;
  /** The parsed body. */
  value?: unknown;
};

/** Written by the Lite to Full conversion (src/lite-full-conversion.ts). */
export type LiteSource = {
  version?: number;
  authorId?: string;
  createdAt?: string;
  versionAuthorId?: string;
  versionCreatedAt?: string;
};

function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** Everyone who saved after the first version, latest editor first. */
export function editorsFromVersions(versions: AttributionVersion[]): DiagramEditor[] {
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
 *
 * A converted copy is filed under the app, so the Lite original's maker is read
 * from the body. Until somebody saves the copy, its last editor is too.
 */
export function attributionFromCustomContent(
  content: AttributionCustomContent | undefined | null,
): DiagramAttribution | null {
  const customContentId = content?.id == null ? undefined : String(content.id).trim();
  if (!customContentId) return null;
  const version = content?.version?.number;
  const source = (content?.value as { liteSource?: LiteSource } | undefined)?.liteSource;
  const original = nonBlank(source?.authorId) ? source : undefined;
  const untouched = original && version === 1 ? original : undefined;
  const createdByAccountId = nonBlank(original?.authorId ?? content?.authorId);
  const lastUpdatedByAccountId = nonBlank(untouched ? untouched.versionAuthorId : content?.version?.authorId);
  const createdAt = nonBlank(original?.createdAt ?? content?.createdAt);
  const updatedAt = untouched
    ? ((untouched.version ?? 0) > 1 ? nonBlank(untouched.versionCreatedAt) : undefined)
    : ((version ?? 0) > 1 ? nonBlank(content?.version?.createdAt) : undefined);
  return {
    customContentId,
    ...(version && { version }),
    ...(createdByAccountId && { createdByAccountId }),
    ...(lastUpdatedByAccountId && { lastUpdatedByAccountId }),
    ...(createdAt && { createdAt }),
    ...(updatedAt && { updatedAt }),
  };
}
