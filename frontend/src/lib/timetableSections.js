import { dayName, modeLabel } from './preferences.js'

export function timetableNames(tables) {
  return {
    group: Object.fromEntries((tables?.student_group ?? []).map((r) => [r.group_id, r.group_name])),
    teacher: Object.fromEntries((tables?.teacher ?? []).map((r) => [r.teacher_id, r.teacher_name])),
    room: Object.fromEntries((tables?.room ?? []).map((r) => [r.room_id, r.room_name])),
    subject: Object.fromEntries((tables?.subject ?? []).map((r) => [r.subject_id, r.subject_name])),
  }
}

/**
 * สร้างรายการครูที่ปรึกษาและกลุ่มเรียนที่ดูแล (ใช้ lookups.advisors จาก backend ก่อน แล้ว fallback คำนวณจากตาราง)
 */
export function buildAdvisorList(tables = {}, rows = []) {
  const fromApi = tables?.advisors
  if (Array.isArray(fromApi) && fromApi.length) {
    return fromApi
      .map((a) => {
        const advisorId = String(a.advisor_id ?? a.teacher_id ?? '').trim()
        const advisorName = String(a.advisor_name ?? a.teacher_name ?? '').trim()
        const groupIds = [...new Set((a.group_ids ?? (a.groups ?? []).map((g) => g.group_id)).map((id) => String(id).trim()).filter(Boolean))]
        return {
          advisor_id: advisorId,
          teacher_id: advisorId,
          advisor_name: advisorName,
          teacher_name: advisorName,
          role: String(a.role ?? '').trim(),
          group_ids: groupIds,
          label: [advisorId, advisorName].filter(Boolean).join(' · '),
        }
      })
      .filter((a) => a.advisor_id && a.group_ids.length)
      .sort((a, b) => a.advisor_id.localeCompare(b.advisor_id))
  }

  const teacherMap = new Map(
    (tables?.teacher ?? []).map((t) => [String(t.teacher_id ?? '').trim(), t])
  )
  const buckets = new Map()
  const addGroup = (advisorId, advisorName, groupId) => {
    const aid = String(advisorId ?? '').trim()
    const gid = String(groupId ?? '').trim()
    if (!aid || !gid) return
    const t = teacherMap.get(aid)
    const name = String(advisorName || t?.teacher_name || '').trim()
    if (!buckets.has(aid)) {
      buckets.set(aid, {
        advisor_id: aid,
        teacher_id: aid,
        advisor_name: name,
        teacher_name: name,
        role: String(t?.role ?? '').trim(),
        group_ids: new Set(),
      })
    }
    buckets.get(aid).group_ids.add(gid)
  }

  for (const g of tables?.student_group ?? []) {
    addGroup(g.advisor_id ?? g.advisor, g.advisor_name, g.group_id)
  }
  for (const r of rows ?? []) {
    if (r.advisor_id) addGroup(r.advisor_id, r.advisor_name, r.group_id)
  }

  return [...buckets.values()]
    .map((item) => ({
      ...item,
      group_ids: [...item.group_ids].sort(),
      label: [item.advisor_id, item.advisor_name].filter(Boolean).join(' · '),
    }))
    .sort((a, b) => a.advisor_id.localeCompare(b.advisor_id))
}

/**
 * คืนข้อมูลครูที่ปรึกษาของกลุ่มเรียนที่ระบุ
 */
export function groupAdvisorInfo(tables = {}, groupId = '', rows = []) {
  const gid = String(groupId ?? '').trim()
  if (!gid) return null
  const group = (tables?.student_group ?? []).find((g) => String(g.group_id ?? '').trim() === gid)
  const teacherMap = new Map((tables?.teacher ?? []).map((t) => [String(t.teacher_id ?? '').trim(), t]))
  let advisorId = String(group?.advisor_id ?? group?.advisor ?? '').trim()
  let advisorName = String(group?.advisor_name ?? '').trim()
  if (!advisorId && rows?.length) {
    const sample = rows.find((r) => String(r.group_id ?? '').trim() === gid && r.advisor_id)
    if (sample) {
      advisorId = String(sample.advisor_id).trim()
      advisorName = String(sample.advisor_name ?? '').trim()
    }
  }
  if (!advisorName && advisorId) {
    advisorName = String(teacherMap.get(advisorId)?.teacher_name ?? '').trim()
  }
  if (!advisorId && !advisorName) return null
  const label = [advisorId, advisorName].filter(Boolean).join(' — ')
  return { advisorId, advisorName, label }
}

export const KEY = { group: 'group_id', teacher: 'teacher_id', room: 'room_id' }
export const MODES = [['group', 'กลุ่มเรียน'], ['teacher', 'ครู'], ['room', 'ห้อง']]

export function getModes() {
  return ['group', 'teacher', 'room'].map((kind) => [kind, modeLabel(kind)])
}

export function timetableSections(rows, names, tables = {}) {
  return getModes().map(([kind, label]) => {
    const grouped = new Map()
    for (const row of rows) {
      const id = row[KEY[kind]]
      if (!grouped.has(id)) grouped.set(id, [])
      grouped.get(id).push(row)
    }
    const ids = [...new Set([...Object.keys(names[kind] ?? {}), ...grouped.keys()])].filter(Boolean).sort()
    return {
      mode: kind,
      label,
      entries: ids.map((id) => {
        const entryRows = grouped.get(id) ?? []
        const adv = kind === 'group' ? groupAdvisorInfo(tables, id, entryRows) : null
        return {
          key: `${kind}:${id}`,
          id,
          mode: kind,
          label,
          title: [id, names[kind]?.[id]].filter(Boolean).join(' · '),
          advisorId: adv?.advisorId ?? '',
          advisorName: adv?.advisorName ?? '',
          advisorLabel: adv?.label ?? '',
          rows: entryRows,
        }
      }),
    }
  })
}

export { dayName }
