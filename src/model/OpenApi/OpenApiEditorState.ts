import yaml from 'js-yaml';
import { DataSource, Diagram, DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram';
import OpenApiExample from '@/model/OpenApi/OpenApiExample';
import type { OpenOutcome } from '@/utils/documentOpening/types';
import { mapOpenErrorToLoadError } from '@/utils/viewerLoadOutcome';

/**
 * Build the Vuex diagram state used by the Swagger editor.
 *
 * A new OpenAPI macro has no persisted Diagram yet, but Swagger still renders
 * OpenApiExample. Keep that visible spec and its type in Vuex as well so
 * consumers such as SyntaxErrorBox/AIRepair read the actual editor content.
 */
export function createOpenApiEditorState(doc?: Diagram, isNew = !doc?.id): Diagram {
  const source = doc?.code ?? '';
  return {
    ...(doc ?? NULL_DIAGRAM),
    diagramType: DiagramType.OpenApi,
    // Figma 01.05: a saved document that did not load is not a new macro, so
    // it gets no example spec.
    code: doc?.loadError ? '' : (isNew && !source ? OpenApiExample : source),
  };
}

/**
 * The editor's document for an openDocument outcome. The editor target opens a
 * new macro as a default doc, so `failed` always means a saved document could
 * not be loaded (404, 403, 5xx or network). Figma 01.05: it opens as "not
 * loaded" — loadError set, so the warning shows and saveToPlatform refuses.
 * A confirmed 404 used to self-heal by saving a new document; no longer.
 */
export function openApiEditorDoc(outcome: OpenOutcome): Diagram {
  if (outcome.kind === 'opened') return outcome.document.doc;
  return { ...NULL_DIAGRAM, loadError: mapOpenErrorToLoadError(outcome.error) };
}

/**
 * Return the title only when the parsed document explicitly contains a string
 * info.title. `undefined` means callers should preserve their current title;
 * an empty string is intentional and may clear it.
 */
export function getOpenApiTitleField(document: unknown): string | undefined {
  if (!document || typeof document !== 'object') return undefined;

  const info = (document as Record<string, unknown>).info;
  if (!info || typeof info !== 'object') return undefined;

  const title = (info as Record<string, unknown>).title;
  return typeof title === 'string' ? title : undefined;
}

export interface OpenApiEditorBaseline {
  readonly code: string;
  readonly title: string;
}

/**
 * Capture primitive values before Swagger and the React Header mutate the
 * shared diagram. The Header reads every YAML document's explicit info.title,
 * preserving empty strings and whitespace; if there is no string title it
 * leaves the loaded diagram title alone.
 */
export function captureOpenApiEditorBaseline(diagram: Pick<Diagram, 'code' | 'title'>): OpenApiEditorBaseline {
  const code = diagram.code ?? '';
  let title = diagram.title ?? '';

  try {
    yaml.loadAll(code, (document) => {
      const parsedTitle = getOpenApiTitleField(document);
      if (parsedTitle !== undefined) title = parsedTitle;
    });
  } catch {
    // Invalid source leaves the Header's current title unchanged.
  }

  return { code, title };
}

export function hasOpenApiEditorChanges(
  baseline: OpenApiEditorBaseline,
  currentSpec: string | undefined,
  currentDiagram: Diagram | undefined,
): boolean {
  return (currentSpec ?? currentDiagram?.code ?? '') !== baseline.code
    || (currentDiagram?.title ?? '') !== baseline.title;
}

export function extractOpenApiTitle(spec: string | undefined): string | undefined {
  if (!spec) return undefined;

  try {
    const document = yaml.load(spec) as Record<string, any> | null;
    const title = getOpenApiTitleField(document);
    if (title === undefined) return undefined;

    const trimmed = title.trim();
    return trimmed || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Build the title-independent OpenAPI content sent to AI title generation.
 *
 * `info.title` is both the editor title and part of the specification. Leaving
 * it in the prompt makes the model echo the current title and, more subtly,
 * changes the dedup hash when a generated title is written back or dismissed.
 * Parse + re-serialize the document without that one field so title-only edits
 * do not count as specification changes. Invalid in-progress source falls back
 * to the raw text rather than blocking the existing best-effort generation.
 */
export function buildOpenApiAiTitleContent(spec: string | undefined): string {
  if (!spec?.trim()) return '';

  try {
    const document = yaml.load(spec) as Record<string, any> | null;
    if (!document || typeof document !== 'object' || Array.isArray(document)) {
      return spec;
    }

    if (document.info && typeof document.info === 'object' && !Array.isArray(document.info)) {
      delete document.info.title;
    }

    return yaml.dump(document).trim();
  } catch {
    return spec;
  }
}

export interface BuildOpenApiSaveDiagramArgs {
  existing?: Diagram;
  spec: string;
  pinToId?: string;
}

/**
 * Build the OpenAPI custom-content body from the live editor state. Parsing
 * info.title is a fallback for create flows so the persisted title cannot be
 * lost even if React's title field and the shared diagram state briefly race.
 */
export function buildOpenApiSaveDiagram({
  existing,
  spec,
  pinToId,
}: BuildOpenApiSaveDiagramArgs): Diagram {
  const explicitTitle = existing?.title?.trim();
  const resolvedTitle = explicitTitle || extractOpenApiTitle(spec);

  return {
    ...(existing ?? {}),
    code: spec,
    diagramType: DiagramType.OpenApi,
    source: DataSource.CustomContent,
    ...(resolvedTitle ? { title: resolvedTitle } : {}),
    ...(pinToId ? { id: pinToId, isCopy: false } : {}),
  } as Diagram;
}
