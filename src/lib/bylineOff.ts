/**
 * Forge app property that hides both Lite byline entries on the whole site.
 * Present = hidden, absent = shown. manifest.yml reads it in displayConditions
 * (`entity: app`), functions/api/byline-visibility.ts writes it; a rename on one
 * side only errors nowhere, so tests/unit/bylineKeyConsistency.spec.ts pins both.
 */
export const BYLINE_OFF_PROPERTY_KEY = 'zenuml-byline-off'
