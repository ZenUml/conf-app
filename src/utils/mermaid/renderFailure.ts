import { validateMermaidSyntax } from './validate';

export type RenderFailure = { kind: 'syntax' | 'too_large' | 'other'; line?: number };

/**
 * Why Mermaid drew nothing, for the notice the viewer shows. A line number is
 * reported only for a parse error, and it is the one the editor highlights.
 */
export async function describeRenderFailure(code: string, error: unknown): Promise<RenderFailure> {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('Edge limit exceeded')) return { kind: 'too_large' };
  if (/(parse|lexical) error/i.test(message)) {
    const line = (await validateMermaidSyntax(code)).location?.startLine;
    if (line) return { kind: 'syntax', line };
  }
  return { kind: 'other' };
}
