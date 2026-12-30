interface ModalExposure {
  shownAt: number
  interacted: boolean
}

const PREFIX = 'zenuml.liteWelcome.exposure:'

export function saveModalExposure(key: string, value: ModalExposure) {
  try { sessionStorage.setItem(PREFIX + key, JSON.stringify(value)) } catch { /* Host close attribution is optional. */ }
}

export function readModalExposure(key: string): ModalExposure | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(PREFIX + key) ?? 'null')
    sessionStorage.removeItem(PREFIX + key)
    return data && Number.isFinite(data.shownAt) && typeof data.interacted === 'boolean' ? data : null
  } catch {
    return null
  }
}

/** Give one iframe responsibility for this display's terminal skip diagnostic. */
export function claimModalDiagnostic(key: string): boolean {
  const storageKey = 'zenuml.liteWelcome.skip-display:' + key
  try {
    if (sessionStorage.getItem(storageKey) !== null) return false
    sessionStorage.setItem(storageKey, '1')
    return true
  } catch {
    return false
  }
}
