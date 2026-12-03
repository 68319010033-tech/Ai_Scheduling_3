const choices = {
  role: ['Leader', 'Teacher'],
  room_type: ['Theory', 'Lab'],
  day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
}

export function suggestCorrection(issue, tables, history) {
  const { type, row, column, reference } = issue
  const value = tables[type]?.rows[row]?.[column]
  if (value == null || !String(value).trim()) return null
  if (issue.duplicatePair) {
    const entries = tables[type].rows
    const current = entries[row]
    const first = entries.findIndex((entry, index) => index < row &&
      Object.keys(entry).length === Object.keys(current).length &&
      Object.keys(current).every((key) => Object.hasOwn(entry, key) && entry[key] === current[key]))
    return first >= 0 ? { duplicateOf: first } : null
  }
  const normalized = String(value).trim().toLowerCase()
  if (reference) {
    const { target, key } = reference
    const matches = tables[target].rows.filter((entry) => String(entry[key]).trim().toLowerCase() === normalized)
    if (matches.length === 1) return { value: matches[0][key] }
    if (!matches.length) {
      const deleted = history.findLast((action) => action.kind === 'remove' && action.type === target && action.row[key] === value)
      if (deleted) return { target, restored: deleted.row, id: value }
    }
    return null
  }
  const canonical = choices[column]?.find((item) => item.toLowerCase() === normalized)
  if (canonical && canonical !== value) return { value: canonical }
  if (['capacity', 'student_count', 'theory', 'practice', 'credit', 'period'].includes(column) && /^\d+\.0+$/.test(normalized)) {
    const integer = normalized.split('.')[0]
    if (['capacity', 'student_count', 'period'].includes(column) && Number(integer) < 1) return null
    if (column === 'period' && Number(integer) > 10) return null
    return { value: integer }
  }
  return null
}
