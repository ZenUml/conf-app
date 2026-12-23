const date = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
})
const month = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })

export function dateLabel(value?: string, monthOnly = false) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Unknown date'
  return (monthOnly ? month : date).format(new Date(value))
}

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const dayThisYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })

/** "Dec 12, 2026"; `short` drops the current year. Empty for a missing date. */
export function dayLabel(value?: string, short = false) {
  if (!value || !Number.isFinite(Date.parse(value))) return ''
  const date = new Date(value)
  return (short && date.getFullYear() === new Date().getFullYear() ? dayThisYear : day).format(date)
}
