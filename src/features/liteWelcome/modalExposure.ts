interface ModalExposure {
  // null marks an intersecting modal that the browser has not confirmed visible.
  shownAt: number | null
  interacted: boolean
}

const PREFIX = 'zenuml.liteWelcome.exposure:'

export function saveModalExposure(key: string, value: ModalExposure) {
  try {
    sessionStorage.setItem(PREFIX + key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function readModalExposure(key: string): ModalExposure | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(PREFIX + key) ?? 'null')
    sessionStorage.removeItem(PREFIX + key)
    return data && (data.shownAt === null || Number.isFinite(data.shownAt))
      && typeof data.interacted === 'boolean' ? data : null
  } catch {
    return null
  }
}
