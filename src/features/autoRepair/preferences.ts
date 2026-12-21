import { ref } from 'vue';

export const AUTO_REPAIR_PREFERENCE_KEY = 'zenuml.auto-repair-pasted-code.v1';
function readPreference() {
  try { return localStorage.getItem(AUTO_REPAIR_PREFERENCE_KEY) !== 'off'; }
  catch { return true; }
}
export const autoRepairEnabled = ref(readPreference());
export function setAutoRepairEnabled(enabled: boolean) {
  autoRepairEnabled.value = enabled;
  try { localStorage.setItem(AUTO_REPAIR_PREFERENCE_KEY, enabled ? 'on' : 'off'); }
  catch { /* The in-memory preference still works in restricted iframes. */ }
}

const ERROR_BAR_MINIMIZED_KEY = 'zenuml.error-bar-minimized.v1';
let inMemoryMinimized = false;

export function useErrorBarPreference() {
  const minimized = ref(inMemoryMinimized);
  try { minimized.value = localStorage.getItem(ERROR_BAR_MINIMIZED_KEY) === 'true'; }
  catch { /* Keep the last choice in this iframe if storage is blocked. */ }

  function setMinimized(value: boolean) {
    minimized.value = inMemoryMinimized = value;
    try {
      if (value) localStorage.setItem(ERROR_BAR_MINIMIZED_KEY, 'true');
      else localStorage.removeItem(ERROR_BAR_MINIMIZED_KEY);
    } catch { /* The current editor can still minimize and restore. */ }
  }
  return { minimized, setMinimized };
}
