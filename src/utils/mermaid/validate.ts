/**
 * Mermaid validation utilities
 */
import { loadMermaid } from './loadMermaid';
import { enqueueMermaid } from './mermaidQueue';
import { normalizeMermaidWhitespace } from './normalizeWhitespace';
import { SyntaxValidationResult } from '../validate/types';
import { extractErrorLineText, findMostRelevantLineNumber, replaceLineNumberInErrorMessage, createErrorLocation } from '../validate/common';

// Mermaid can remove %% comments before parsing a sequence diagram. For a
// NEWLINE diagnostic, the text just before the caret is the end of the
// offending line. Only remap when the excerpt and column identify one row.
function sequenceNewlineLocation(code: string, message: string, endColumn: number) {
  if (!/^\s*sequenceDiagram\b/m.test(code)) return null;
  const match = message.match(/\n([^\n]+)\n(-+)\^/);
  if (!match) return null;
  const suffix = match[1].slice(0, match[2].length).replace(/^\.\.\./, '');
  if (!suffix.trim()) return null;
  const lines = code.split(/\r?\n/);
  let found = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length !== endColumn || !line.trim() || line.trimStart().startsWith('%%')) continue;
    if (!line.endsWith(suffix) && !suffix.endsWith(line)) continue;
    if (found !== -1) return null;
    found = i;
  }
  if (found === -1) return null;
  const row = found + 1;
  return createErrorLocation(row, row, lines[found].search(/\S/) + 1, endColumn + 1,
    replaceLineNumberInErrorMessage(message, row));
}

/**
 * Validates Mermaid syntax and returns detailed error information
 * @param code The Mermaid code to validate
 * @returns Promise<SyntaxValidationResult> with valid flag and error details if invalid
 */
export async function validateMermaidSyntax(rawCode: string): Promise<SyntaxValidationResult> {
  // Pasted U+00A0 is not a syntax error the author can see or fix — normalise
  // before parsing so the editor doesn't report one. See normalizeWhitespace.
  const code = normalizeMermaidWhitespace(rawCode);
  try {
    // No initialize() here: it would replace the renderer's site config
    // (MERMAID_CONFIG) for every later render in this iframe, and parse() needs
    // no special settings to report syntax errors. Queued with renders because
    // parse() shares Mermaid's parser state (#931).
    await enqueueMermaid(async () => {
      const mermaid = await loadMermaid();
      await mermaid.parse(code);
    });
    return {
      valid: true,
      error: null,
      location: null
    };
  } catch (error: any) {
    const linkStyleError = await explainLinkStyleError(code, error);
    if (linkStyleError) {
      return linkStyleError;
    }
    const errorMessage = error?.message || String(error) || 'Unknown error';

    // Attempt to extract line and column information from the error
    let location = null;

    // If the error has location information (like the hash.loc in the reference)
    if (error?.hash?.loc) {
      const { first_line, last_line, first_column, last_column } = error.hash.loc;
      const errorLineText = extractErrorLineText(errorMessage);
      const realLineNumber = findMostRelevantLineNumber(errorLineText, code);

      const newline = error.hash.token === 'NEWLINE'
        ? sequenceNewlineLocation(code, errorMessage, last_column)
        : null;
      location = newline ?? createErrorLocation(
        realLineNumber !== -1 ? realLineNumber : first_line,
        realLineNumber !== -1 ? realLineNumber + 1 : last_line,
        first_column,
        last_column + (first_column === last_column ? 0 : 5), // Adjust end column similar to reference
        replaceLineNumberInErrorMessage(errorMessage, realLineNumber !== -1 ? realLineNumber : first_line)
      );
    } else {
      // Fallback: try to extract line number from error message
      const errorLineText = extractErrorLineText(errorMessage);
      const realLineNumber = findMostRelevantLineNumber(errorLineText, code);

      if (realLineNumber !== -1) {
        const replacedMessage = replaceLineNumberInErrorMessage(errorMessage, realLineNumber);
        location = createErrorLocation(
          realLineNumber,
          realLineNumber,
          0,
          10, // Default end column for rough highlighting
          replacedMessage
        );
      } else {
        // Try to extract from error message with regex
        const lineMatch = errorMessage.match(/line (\d+)/i);
        if (lineMatch) {
          const lineNo = parseInt(lineMatch[1], 10);
          location = createErrorLocation(
            lineNo,
            lineNo,
            0,
            10,
            errorMessage
          );
        }
      }
    }

    console.error('Mermaid syntax validation error:', errorMessage, location);
    return {
      valid: false,
      error: location?.message || errorMessage,
      location
    };
  }
}

// `linkStyle N` with N past the last link makes mermaid's flowchart db throw a
// bare TypeError — "Cannot set properties of undefined (setting 'style')" —
// with no line number. Neither the author nor AI Repair can act on that, so
// count the links (parse again without the linkStyle lines) and name the line.
const LINK_STYLE_LINE = /^\s*linkStyle\s+([\d\s,]+?)\s+\S/;

async function explainLinkStyleError(code: string, error: any): Promise<SyntaxValidationResult | null> {
  if (!/setting 'style'/.test(String(error?.message ?? ''))) return null;
  const lines = code.split('\n');
  const linkStyleLines = lines
    .map((text, index) => ({ match: LINK_STYLE_LINE.exec(text), lineNumber: index + 1 }))
    .filter((entry) => entry.match);
  if (!linkStyleLines.length) return null;

  let linkCount: number;
  try {
    const withoutLinkStyles = lines.filter((text) => !LINK_STYLE_LINE.test(text)).join('\n');
    linkCount = await enqueueMermaid(async () => {
      const mermaid = await loadMermaid();
      const diagram = await mermaid.mermaidAPI.getDiagramFromText(withoutLinkStyles);
      return (diagram.db as { getEdges: () => unknown[] }).getEdges().length;
    });
  } catch {
    return null;
  }

  for (const { match, lineNumber } of linkStyleLines) {
    const indexes = match![1].split(',').map((part) => Number(part.trim()));
    const bad = indexes.find((index) => Number.isInteger(index) && index >= linkCount);
    if (bad === undefined) continue;
    const range = linkCount > 0
      ? `The diagram has ${linkCount} link${linkCount === 1 ? '' : 's'}, numbered 0 to ${linkCount - 1}.`
      : 'The diagram has no links.';
    const message = `Parse error on line ${lineNumber}: linkStyle ${bad} points to a link that does not exist. ${range}`;
    const lineLength = lines[lineNumber - 1].length;
    return {
      valid: false,
      error: message,
      location: createErrorLocation(lineNumber, lineNumber, 0, lineLength, message),
    };
  }
  return null;
}

/**
 * Validates mermaid syntax and updates Vuex store with error
 * @param code - The mermaid diagram code to validate
 * @param store - The Vuex store instance
 * @param actionName - The name of the store action to dispatch (defaults to 'updateError')
 * @returns Promise<string | null> error message if validation fails, null otherwise
 */
export const validateMermaidSyntaxForStore = async (
  code: string,
  store?: any,
  actionName: string = 'updateError'
): Promise<string | null> => {
  const result = await validateMermaidSyntax(code);

  if (store && actionName) {
    store.dispatch(actionName, result.error);
  }

  return result.error;
};
