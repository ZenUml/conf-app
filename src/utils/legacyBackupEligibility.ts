// Which Connect-era uuid-only macro may get a zenuml-<uuid>.png backup.
//
// Each macro runs in its own iframe, so this module-level set holds at most the
// one macro this iframe renders. A uuid is marked only when the diagram was
// restored from storage that belongs to THIS page:
//   - the page's own legacy content property (zenuml-*-macro-<uuid>-body), or
//   - a custom content titled with the uuid that lives on this page (not a copy).
//
// Not marked, so never backed up:
//   - a cross-page copy restored from another page's custom content: that page
//     may be more restricted, and a backup here would expose its diagram to
//     readers of this page (Codex review on #1544);
//   - a macro whose data was not found, where a viewer may show a starter
//     example that is not the saved diagram.

const restoredOnThisPage = new Set<string>();

export function markLegacyRestoredOnThisPage(uuid: string): void {
  if (uuid) restoredOnThisPage.add(uuid);
}

export function isLegacyRestoredOnThisPage(uuid: string | undefined): boolean {
  return !!uuid && restoredOnThisPage.has(uuid);
}

/** Test-only reset. */
export function resetLegacyRestoredOnThisPage(): void {
  restoredOnThisPage.clear();
}
