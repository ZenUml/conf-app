// ADR-0013 5.4 / P4: a flagged macro whose content is not on the host page
// yet shows nothing to anyone but its author's browser. Empty body, zero
// height: no placeholder, no message, no state.
export function renderNothingForUnsyncedMacro(): void {
  try {
    const app = document.getElementById('app');
    if (app) app.replaceChildren();
    document.documentElement.style.height = '0px';
    document.body.style.margin = '0';
    document.body.style.height = '0px';
    document.body.setAttribute('data-unsynced-macro', 'hidden');
  } catch {
    // nothing to render anyway
  }
}
