/**
 * The three diagram kinds the insert-hint banner offers, in rotation order.
 * Each names the slash command a person types in the Confluence editor.
 */
export type InsertHintTabId = 'mermaid' | 'drawio' | 'swagger';

export interface InsertHintMenuRow {
  /** The title of the real Confluence macro as it appears in the slash menu. */
  title: string;
  /** Our row takes the tab's logo and the highlight; others get a gray icon. */
  ours: boolean;
}

export interface InsertHintTab {
  id: InsertHintTabId;
  title: string;
  description: string;
  command: string;
  /** Label of the macro chip that replaces the typed line. */
  chipLabel: string;
  /** Rows of the mock slash menu, our macro first. */
  menuRows: readonly InsertHintMenuRow[];
  /** Number of `.ih-el` elements in the preview; sets the build stagger. */
  previewElements: number;
}

export const INSERT_HINT_TABS: readonly InsertHintTab[] = [
  {
    id: 'mermaid',
    title: 'Mermaid',
    description: 'Flowcharts and sequences',
    command: '/mermaid',
    chipLabel: 'Mermaid',
    menuRows: [
      { title: 'Diagram (Mermaid, PlantUML & ZenUML)', ours: true },
      { title: 'Embed a Diagram, Graph or API Spec', ours: false },
    ],
    previewElements: 7,
  },
  {
    id: 'drawio',
    title: 'draw.io',
    description: 'Systems and services',
    command: '/drawio',
    chipLabel: 'draw.io',
    menuRows: [{ title: 'Graph (DrawIO)', ours: true }],
    previewElements: 9,
  },
  {
    id: 'swagger',
    title: 'Swagger',
    description: 'Endpoints from OpenAPI',
    command: '/swagger',
    chipLabel: 'Swagger',
    menuRows: [{ title: 'OpenAPI / Swagger', ours: true }],
    previewElements: 4,
  },
];

/** Time each tab stays selected: typing, then the preview builds. */
export const ROTATE_STEP_MS = 4000;

/** Moments inside one tab's pass, in ms. */
export const TYPING_TIMELINE = {
  /** "/" typed, the slash menu opens. */
  slash: 300,
  /** The first four characters ("/mer") are in; the menu is filtered. */
  filter: 800,
  /** The whole command is typed. */
  full: 1200,
  /** Enter is pressed; our row is pressed. */
  enter: 1500,
  /** The macro chip replaces the line; the preview starts to build. */
  chip: 1800,
} as const;

/** Per-element fade-in of the preview build. */
export const BUILD_FADE_MS = 260;
const BUILD_STAGGER_MS = 280;

/**
 * Stagger between preview elements. The build runs from the chip (1.8 s) to the
 * end of the pass, so a preview with many elements gets a tighter stagger than
 * the default and still finishes by the end.
 */
export function buildStaggerMs(elementCount: number): number {
  if (elementCount <= 1) return BUILD_STAGGER_MS;
  const window = ROTATE_STEP_MS - TYPING_TIMELINE.chip - BUILD_FADE_MS;
  return Math.min(BUILD_STAGGER_MS, Math.floor(window / (elementCount - 1)));
}

export interface InsertHintLeftState {
  /** The typed text, e.g. "/mer". Empty before the slash. */
  text: string;
  /** Screencast key overlay: one letter, or "Enter ↵"; null when none. */
  key: string | null;
  menuOpen: boolean;
  /** Our row is highlighted (the menu is filtered). */
  highlighted: boolean;
  /** Our row is pressed (Enter). */
  pressed: boolean;
  /** The macro chip has replaced the line. */
  chip: boolean;
}

/**
 * What the mock editor shows `t` ms into a tab's pass. Typing is per character
 * but lands on the design keyframes: "/" at 0.3 s, "/mer" at 0.8 s, the whole
 * command at 1.2 s, Enter at 1.5 s, the chip at 1.8 s.
 */
export function leftStateAt(command: string, t: number): InsertHintLeftState {
  const L = TYPING_TIMELINE;
  let typed = 0;
  if (t >= L.slash) {
    typed = 1;
    // Characters 2..4 spread over slash..filter, the rest over filter..full.
    const first = Math.min(3, command.length - 1);
    for (let k = 1; k <= first; k += 1) {
      if (t >= L.slash + (k * (L.filter - L.slash)) / first) typed = 1 + k;
    }
    const rest = command.length - 4;
    for (let k = 1; k <= rest; k += 1) {
      if (t >= L.filter + (k * (L.full - L.filter)) / rest) typed = 4 + k;
    }
  }
  const chip = t >= L.chip;
  let key: string | null = null;
  if (!chip) {
    if (t >= L.enter) key = 'Enter ↵';
    else if (typed > 0) key = command[typed - 1].toUpperCase();
  }
  return {
    text: chip ? '' : command.slice(0, typed),
    key,
    menuOpen: t >= L.slash && !chip,
    highlighted: t >= L.filter && !chip,
    pressed: t >= L.enter && !chip,
    chip,
  };
}

/** How a tab became selected. */
export type InsertHintSwitchSource = 'auto' | 'click' | 'keyboard';

/**
 * Rotation plan: Mermaid, draw.io, Swagger, then back to Mermaid and
 * stop. `step` counts automatic switches, starting at 1. Returns the index to
 * show at that step, or null once the pass is over (more switches than tabs).
 */
export function nextAutoIndex(index: number, step: number): number | null {
  if (step > INSERT_HINT_TABS.length) return null;
  return (index + 1) % INSERT_HINT_TABS.length;
}
