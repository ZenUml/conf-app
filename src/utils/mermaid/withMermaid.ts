import { loadMermaid, useOtherMermaidCopy } from './loadMermaid';
import { isModuleLoadFailure } from './moduleFailure';

/**
 * Runs `operation` with the shared Mermaid instance. Diagram and layout modules
 * load while it runs, out of reach of the loader's retry; when one fails, the
 * operation runs once more on the other copy of Mermaid. A page switches this
 * way at most once, and never for a syntax error.
 */
export async function withMermaid<T>(operation: (mermaid: any) => Promise<T>): Promise<T> {
  const mermaid = await loadMermaid();
  try {
    return await operation(mermaid);
  } catch (error) {
    if (!isModuleLoadFailure(error) || !useOtherMermaidCopy()) throw error;
    return operation(await loadMermaid());
  }
}
