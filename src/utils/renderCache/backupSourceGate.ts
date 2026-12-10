// Placeholder with today's behaviour (every rendered source is backed up);
// the next commit implements the gate.
export function holdBackupForCachedRender(): (confirmedSource: string | undefined) => void {
  return () => undefined;
}

export async function isBackupSourceConfirmed(_renderedSource: string): Promise<boolean> {
  return true;
}

export function _resetForTesting(): void {}
