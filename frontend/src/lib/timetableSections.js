import { dayName, modeLabel } from './preferences'

export function timetableNames(tables) {
  return {
    group: Object.fromEntries((tables.student_group ?? []).map((r) => [r.group_id, r.group_name])),
    teacher: Object.fromEntries((tables.teacher ?? []).map((r) => [r.teacher_id, r.teacher_name])),
    room: Object.fromEntries((tables.room ?? []).map((r) => [r.room_id, r.room_name])),
    subject: Object.fromEntries((tables.subject ?? []).map((r) => [r.subject_id, r.subject_name])),
  }
}

export const KEY = { group: 'group_id', teacher: 'teacher_id', room: 'room_id' }
export const MODES = [['group', 'กลุ่มเรียน'], ['teacher', 'ครู'], ['room', 'ห้อง']]

export function getModes() {
  return ['group', 'teacher', 'room'].map((kind) => [kind, modeLabel(kind)])
}

export function timetableSections(rows, names) {
  return getModes().map(([kind, label]) => {
    const grouped = new Map()
    for (const row of rows) {
      const id = row[KEY[kind]]
      if (!grouped.has(id)) grouped.set(id, [])
      grouped.get(id).push(row)
    }
    const ids = [...new Set([...Object.keys(names[kind]), ...grouped.keys()])].filter(Boolean).sort()
    return {
      mode: kind,
      label,
      entries: ids.map((id) => ({
        key: `${kind}:${id}`,
        mode: kind,
        label,
        title: [id, names[kind][id]].filter(Boolean).join(' · '),
        rows: grouped.get(id) ?? [],
      })),
    }
  })
}

export { dayName }
