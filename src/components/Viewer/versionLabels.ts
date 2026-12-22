const date = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
})
const month = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })

export function dateLabel(value?: string, monthOnly = false) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Unknown date'
  return (monthOnly ? month : date).format(new Date(value))
}
