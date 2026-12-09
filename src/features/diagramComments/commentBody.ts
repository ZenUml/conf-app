// The body of a diagram comment (#1047): an optional @mention of the diagram's
// creator, the reader's text, then one line that links back to the diagram.
// The link (diagramLink in features/diagramLink) is what ties the comment to the
// diagram; clicking it in Confluence opens the page and reveals the macro.
import { readDiagramLink } from '@/features/diagramLink/linkReveal';

interface AdfNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type?: string; attrs?: Record<string, unknown> }>;
  content?: AdfNode[];
}

export interface DiagramComment {
  id: string;
  authorId: string;
  createdAt: string;
  /** What the reader wrote, mention included, without the back-link line. */
  text: string;
  diagramId: string;
  nonce: string | null;
}

/** A short random token that makes each comment's link unique, so a read-back can find it. */
export function newNonce(): string {
  return crypto.randomUUID().slice(0, 8);
}

export function buildCommentAdf(input: {
  text: string;
  /** `text` is required: without it Confluence's notification shows "@unknown" (CONFCLOUD-84905). */
  mention: { accountId: string; displayName: string } | null;
  link: { href: string; label: string };
}) {
  const paragraphs: AdfNode[] = input.text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map(block => block.trim())
    .filter(Boolean)
    .map(block => ({
      type: 'paragraph',
      content: block.split('\n').flatMap((line, i) => [
        ...(i > 0 ? [{ type: 'hardBreak' }] : []),
        ...(line ? [{ type: 'text', text: line }] : []),
      ]),
    }));
  if (input.mention) {
    const first = paragraphs[0];
    first.content = [
      { type: 'mention', attrs: { id: input.mention.accountId, text: `@${input.mention.displayName}` } },
      { type: 'text', text: ' ' },
      ...(first.content ?? []),
    ];
  }
  paragraphs.push({
    type: 'paragraph',
    content: [{ type: 'text', text: input.link.label, marks: [{ type: 'link', attrs: { href: input.link.href } }] }],
  });
  return { version: 1, type: 'doc', content: paragraphs };
}

function linkOf(node: AdfNode): { diagramId: string; nonce: string | null } | null {
  for (const mark of node.marks ?? []) {
    const href = mark.type === 'link' ? mark.attrs?.href : undefined;
    const link = typeof href === 'string' ? readDiagramLink(href) : null;
    if (link) return link;
  }
  for (const child of node.content ?? []) {
    const link = linkOf(child);
    if (link) return link;
  }
  return null;
}

function plainText(node: AdfNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return String(node.attrs?.text ?? '');
  return (node.content ?? []).map(plainText).join('');
}

/** A footer comment as a diagram comment, or null when it does not link to a diagram. */
export function readComment(raw: { id: string; authorId: string; createdAt: string; adf: AdfNode }): DiagramComment | null {
  const link = linkOf(raw.adf);
  if (!link) return null;
  const text = (raw.adf.content ?? [])
    .filter(block => !linkOf(block))
    .map(block => plainText(block).trim())
    .filter(Boolean)
    .join('\n');
  return { id: raw.id, authorId: raw.authorId, createdAt: raw.createdAt, text, ...link };
}
