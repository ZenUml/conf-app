import md5 from 'md5';

/** A queued upload or a slow capture may outlive the content it rendered. */
export async function currentMermaidBackup(
  customContentId: string,
  hash: string,
  read: (path: string) => Promise<Response>,
): Promise<boolean> {
  const response = await read(`/api/v2/custom-content/${encodeURIComponent(customContentId)}?body-format=raw`);
  if (!response.ok) throw new Error(`Backup source lookup failed (${response.status})`);
  const document = JSON.parse((await response.json()).body.raw.value);
  return (!document.diagramType || document.diagramType === 'mermaid')
    && typeof document.mermaidCode === 'string' && md5(document.mermaidCode) === hash;
}
