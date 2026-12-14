import { AppError } from './errors.js'
import { DAY_ORDER } from './datasetService.js'
import { newId } from './store.js'

const DAY_ALIASES = new Map([
  ['mon', 'Mon'],
  ['monday', 'Mon'],
  ['จันทร์', 'Mon'],
  ['tue', 'Tue'],
  ['tuesday', 'Tue'],
  ['อังคาร', 'Tue'],
  ['wed', 'Wed'],
  ['wednesday', 'Wed'],
  ['พุธ', 'Wed'],
  ['thu', 'Thu'],
  ['thursday', 'Thu'],
  ['พฤหัสบดี', 'Thu'],
  ['fri', 'Fri'],
  ['friday', 'Fri'],
  ['ศุกร์', 'Fri'],
])

export const CUSTOM_CONSTRAINT_TYPES = [
  {
    type: 'teacher_unavailable',
    nameTh: 'ครูไม่ว่าง (ห้ามจัดสอน)',
    nameEn: 'Teacher unavailable',
    descriptionTh: 'ห้ามจัดครูผู้สอนที่ระบุ (หรือตามตำแหน่ง) ลงสอนในวัน/คาบที่กำหนด',
    descriptionEn: 'Prevent a teacher (or role) from teaching on a specific day/periods.',
    fields: ['teacherId', 'role', 'day', 'periods'],
  },
  {
    type: 'room_unavailable',
    nameTh: 'ห้องเรียนไม่ว่าง (ห้ามใช้งาน)',
    nameEn: 'Room unavailable',
    descriptionTh: 'ห้ามจัดใช้ห้องเรียนที่ระบุในวัน/คาบที่กำหนด',
    descriptionEn: 'Prevent a room from being used on a specific day/periods.',
    fields: ['roomId', 'day', 'periods'],
  },
  {
    type: 'group_unavailable',
    nameTh: 'กลุ่มเรียนไม่ว่าง (ห้ามจัดเรียน)',
    nameEn: 'Student group unavailable',
    descriptionTh: 'ห้ามจัดตารางให้กลุ่มเรียนที่ระบุในวัน/คาบที่กำหนด',
    descriptionEn: 'Prevent a student group from having classes on a specific day/periods.',
    fields: ['groupId', 'day', 'periods'],
  },
  {
    type: 'pin_slot',
    nameTh: 'ล็อกวิชา/คาบ/ครู/ห้องเอง',
    nameEn: 'Pin subject to slot/teacher/room',
    descriptionTh: 'บังคับให้รายวิชา (ของกลุ่มที่ระบุหรือทุกกลุ่ม) จัดในวัน/คาบเริ่มต้น หรือครู/ห้องที่กำหนด',
    descriptionEn: 'Force a subject (for a group or all groups) onto a specific day/start period/teacher/room.',
    fields: ['subjectId', 'groupId', 'day', 'startPeriod', 'periods', 'teacherId', 'roomId'],
  },
  {
    type: 'max_periods_per_day',
    nameTh: 'จำกัดจำนวนคาบสูงสุดต่อวัน',
    nameEn: 'Max periods per day',
    descriptionTh: 'กำหนดจำนวนคาบเรียนสูงสุดต่อวันสำหรับกลุ่มเรียนหรือครูที่ระบุ',
    descriptionEn: 'Cap daily periods for a specific student group or teacher.',
    fields: ['targetType', 'targetId', 'maxPeriods', 'day'],
  },
]

const SUPPORTED_TYPE_SET = new Set(CUSTOM_CONSTRAINT_TYPES.map((t) => t.type))

function normalizeDay(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  return DAY_ALIASES.get(s.toLowerCase()) || (DAY_ORDER.includes(s) ? s : '')
}

function normalizePeriods(rawPeriods, rawSinglePeriod) {
  const out = new Set()
  if (Array.isArray(rawPeriods)) {
    for (const item of rawPeriods) {
      const n = Number.parseInt(String(item ?? '').trim(), 10)
      if (Number.isInteger(n) && n >= 1 && n <= 20) out.add(n)
    }
  } else if (typeof rawPeriods === 'string' && rawPeriods.trim()) {
    for (const token of rawPeriods.split(/[,;\s]+/)) {
      const n = Number.parseInt(token.trim(), 10)
      if (Number.isInteger(n) && n >= 1 && n <= 20) out.add(n)
    }
  }
  if (rawSinglePeriod !== undefined && rawSinglePeriod !== null && String(rawSinglePeriod).trim() !== '') {
    const n = Number.parseInt(String(rawSinglePeriod).trim(), 10)
    if (Number.isInteger(n) && n >= 1 && n <= 20) out.add(n)
  }
  return [...out].sort((a, b) => a - b)
}

function buildDefaultLabel(type, params) {
  const pText = params.periods?.length ? ` คาบ ${params.periods.join(',')}` : ' ทั้งวัน'
  if (type === 'teacher_unavailable') {
    const who = params.teacherId ? `ครู ${params.teacherId}` : `ตำแหน่ง ${params.role}`
    return `${who} ห้ามสอน ${params.day}${pText}`
  }
  if (type === 'room_unavailable') {
    return `ห้อง ${params.roomId} งดใช้งาน ${params.day}${pText}`
  }
  if (type === 'group_unavailable') {
    return `กลุ่ม ${params.groupId} งดเรียน ${params.day}${pText}`
  }
  if (type === 'pin_slot') {
    const parts = [`ล็อกวิชา ${params.subjectId}`]
    if (params.groupId) parts.push(`กลุ่ม ${params.groupId}`)
    if (params.day) parts.push(params.day)
    if (params.startPeriod) parts.push(`เริ่มคาบ ${params.startPeriod}`)
    else if (params.periods?.length) parts.push(`คาบ ${params.periods.join(',')}`)
    if (params.teacherId) parts.push(`ครู ${params.teacherId}`)
    if (params.roomId) parts.push(`ห้อง ${params.roomId}`)
    return parts.join(' · ')
  }
  if (type === 'max_periods_per_day') {
    const who = params.targetType === 'teacher' ? `ครู ${params.targetId}` : `กลุ่ม ${params.targetId}`
    const daySuffix = params.day ? ` (${params.day})` : ' (ทุกวัน)'
    return `${who} ไม่เกิน ${params.maxPeriods} คาบ/วัน${daySuffix}`
  }
  return type
}

/**
 * Validate and normalize a single custom manual constraint against optional dataset tables.
 */
export function normalizeCustomConstraint(raw, { tables = null, existingId = null } = {}) {
  if (!raw || typeof raw !== 'object') {
    throw new AppError(400, 'INVALID_CUSTOM_CONSTRAINT', 'รูปแบบเงื่อนไขเพิ่มเติมไม่ถูกต้อง')
  }

  const type = String(raw.type || '').trim().toLowerCase()
  if (!SUPPORTED_TYPE_SET.has(type)) {
    throw new AppError(
      400,
      'INVALID_CUSTOM_CONSTRAINT_TYPE',
      `ไม่รองรับประเภทเงื่อนไขเพิ่มเติม "${type}"`,
      { supportedTypes: [...SUPPORTED_TYPE_SET] }
    )
  }

  const src = raw.params && typeof raw.params === 'object' ? { ...raw, ...raw.params } : raw
  const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled)

  const teacherIds = tables
    ? new Set((tables.teacher?.rows || []).map((r) => String(r.teacher_id || '').trim()).filter(Boolean))
    : null
  const roomIds = tables
    ? new Set((tables.room?.rows || []).map((r) => String(r.room_id || '').trim()).filter(Boolean))
    : null
  const groupIds = tables
    ? new Set((tables.student_group?.rows || []).map((r) => String(r.group_id || '').trim()).filter(Boolean))
    : null
  const subjectIds = tables
    ? new Set((tables.subject?.rows || []).map((r) => String(r.subject_id || '').trim()).filter(Boolean))
    : null

  let params = {}

  if (type === 'teacher_unavailable') {
    const teacherId = String(src.teacherId ?? src.teacher_id ?? '').trim()
    const roleRaw = String(src.role ?? '').trim()
    const role = roleRaw.toLowerCase() === 'leader' ? 'Leader' : roleRaw.toLowerCase() === 'teacher' ? 'Teacher' : ''
    const day = normalizeDay(src.day)
    const periods = normalizePeriods(src.periods, src.period)
    if (!teacherId && !role) {
      throw new AppError(400, 'INVALID_CUSTOM_CONSTRAINT', 'เงื่อนไข teacher_unavailable ต้องระบุ teacherId หรือ role')
    }
    if (!day) {
      throw new AppError(400, 'INVALID_CUSTOM_CONSTRAINT', 'เงื่อนไข teacher_unavailable ต้องระบุวัน (Mon–Fri)')
    }
    if (teacherId && teacherIds && !teacherIds.has(teacherId)) {
      throw new AppError(400, 'UNKNOWN_REFERENCE', `ไม่พบรหัสครู "${teacherId}" ใน teacher.csv`)
    }
    params = { ...(teacherId ? { teacherId } : {}), ...(role ? { role } : {}), day, periods }
  } else if (type === 'room_unavailable') {
    const roomId = String(src.roomId ?? src.room_id ?? '').trim()
    const day = normalizeDay(src.day)
    const periods = normalizePeriods(src.periods, src.period)
    if (!roomId || !day) {
      throw new AppError(400, 'INVALID_CUSTOM_CONSTRAINT', 'เงื่อนไข room_unavailable ต้องระบุ roomId และ day')
    }
    if (roomIds && !roomIds.has(roomId)) {
      throw new AppError(400, 'UNKNOWN_REFERENCE', `ไม่พบรหัสห้อง "${roomId}" ใน room.csv`)
    }
    params = { roomId, day, periods }
  } else if (type === 'group_unavailable') {
    const groupId = String(src.groupId ?? src.group_id ?? '').trim()
    const day = normalizeDay(src.day)
    const periods = normalizePeriods(src.periods, src.period)
    if (!groupId || !day) {
      throw new AppError(400, 'INVALID_CUSTOM_CONSTRAINT', 'เงื่อนไข group_unavailable ต้องระบุ groupId และ day')
    }
    if (groupIds && !groupIds.has(groupId)) {
      throw new AppError(400, 'UNKNOWN_REFERENCE', `ไม่พบรหัสกลุ่มเรียน "${groupId}" ใน student_group.csv`)
    }
    params = { groupId, day, periods }
  } else if (type === 'pin_slot') {
    const subjectId = String(src.subjectId ?? src.subject_id ?? '').trim()
    const groupId = String(src.groupId ?? src.group_id ?? '').trim()
    const teacherId = String(src.teacherId ?? src.teacher_id ?? '').trim()
    const roomId = String(src.roomId ?? src.room_id ?? '').trim()
    const day = normalizeDay(src.day)
    const periods = normalizePeriods(src.periods, src.period)
    const spRaw = src.startPeriod ?? src.start_period
    const startPeriod =
      spRaw !== undefined && spRaw !== null && String(spRaw).trim() !== ''
        ? Number.parseInt(String(spRaw).trim(), 10)
        : periods.length > 0
          ? periods[0]
          : null

    if (!subjectId) {
      throw new AppError(400, 'INVALID_CUSTOM_CONSTRAINT', 'เงื่อนไข pin_slot ต้องระบุ subjectId')
    }
    if (!day && !startPeriod && !teacherId && !roomId) {
      throw new AppError(
        400,
        'INVALID_CUSTOM_CONSTRAINT',
        'เงื่อนไข pin_slot ต้องระบุอย่างน้อย 1 อย่าง: day, startPeriod/periods, teacherId หรือ roomId'
      )
    }
    if (subjectIds && !subjectIds.has(subjectId)) {
      throw new AppError(400, 'UNKNOWN_REFERENCE', `ไม่พบรหัสวิชา "${subjectId}" ใน subject.csv`)
    }
    if (groupId && groupIds && !groupIds.has(groupId)) {
      throw new AppError(400, 'UNKNOWN_REFERENCE', `ไม่พบรหัสกลุ่มเรียน "${groupId}" ใน student_group.csv`)
    }
    if (teacherId && teacherIds && !teacherIds.has(teacherId)) {
      throw new AppError(400, 'UNKNOWN_REFERENCE', `ไม่พบรหัสครู "${teacherId}" ใน teacher.csv`)
    }
    if (roomId && roomIds && !roomIds.has(roomId)) {
      throw new AppError(400, 'UNKNOWN_REFERENCE', `ไม่พบรหัสห้อง "${roomId}" ใน room.csv`)
    }
    params = {
      subjectId,
      ...(groupId ? { groupId } : {}),
      ...(day ? { day } : {}),
      ...(Number.isInteger(startPeriod) && startPeriod > 0 ? { startPeriod } : {}),
      ...(periods.length > 0 ? { periods } : {}),
      ...(teacherId ? { teacherId } : {}),
      ...(roomId ? { roomId } : {}),
    }
  } else if (type === 'max_periods_per_day') {
    let targetType = String(src.targetType ?? src.target_type ?? '').trim().toLowerCase()
    let targetId = String(src.targetId ?? src.target_id ?? '').trim()
    if (!targetId && (src.groupId ?? src.group_id)) {
      targetType = 'group'
      targetId = String(src.groupId ?? src.group_id).trim()
    } else if (!targetId && (src.teacherId ?? src.teacher_id)) {
      targetType = 'teacher'
      targetId = String(src.teacherId ?? src.teacher_id).trim()
    }
    const maxPeriods = Number.parseInt(String(src.maxPeriods ?? src.max_periods ?? '').trim(), 10)
    const day = normalizeDay(src.day)
    if (!['group', 'teacher'].includes(targetType) || !targetId) {
      throw new AppError(
        400,
        'INVALID_CUSTOM_CONSTRAINT',
        'เงื่อนไข max_periods_per_day ต้องระบุ targetType (group/teacher) และ targetId'
      )
    }
    if (!Number.isInteger(maxPeriods) || maxPeriods < 0 || maxPeriods > 12) {
      throw new AppError(
        400,
        'INVALID_CUSTOM_CONSTRAINT',
        'ค่า maxPeriods ต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง 12'
      )
    }
    if (targetType === 'group' && groupIds && !groupIds.has(targetId)) {
      throw new AppError(400, 'UNKNOWN_REFERENCE', `ไม่พบรหัสกลุ่มเรียน "${targetId}" ใน student_group.csv`)
    }
    if (targetType === 'teacher' && teacherIds && !teacherIds.has(targetId)) {
      throw new AppError(400, 'UNKNOWN_REFERENCE', `ไม่พบรหัสครู "${targetId}" ใน teacher.csv`)
    }
    params = {
      targetType,
      targetId,
      maxPeriods,
      ...(day ? { day } : {}),
    }
  }

  const label = String(raw.label || '').trim() || buildDefaultLabel(type, params)
  const now = new Date().toISOString()

  return {
    id: existingId || String(raw.id || '').trim() || newId('cc'),
    type,
    enabled,
    label,
    params,
    createdAt: raw.createdAt || now,
    updatedAt: now,
  }
}

export function normalizeCustomConstraintsList(rawList, { tables = null } = {}) {
  if (!rawList) return []
  if (!Array.isArray(rawList)) {
    throw new AppError(400, 'INVALID_CUSTOM_CONSTRAINT', 'customConstraints ต้องเป็นอาเรย์')
  }
  return rawList.map((item) => normalizeCustomConstraint(item, { tables }))
}

/**
 * Independently verify schedule rows against enabled custom manual constraints.
 */
export function validateCustomConstraintsRows({ constraints = [], tables = {}, rows = [] }) {
  const active = (constraints || []).filter((c) => c && c.enabled !== false)
  if (active.length === 0) {
    return { activeCount: 0, violations: [], ruleResult: null }
  }

  const teachers = new Map(
    (tables?.teacher?.rows || []).map((t) => [String(t.teacher_id || '').trim(), t])
  )
  const timeslots = new Map(
    (tables?.timeslot?.rows || []).map((ts) => [
      String(ts.timeslot_id || '').trim(),
      {
        day: String(ts.day || '').trim(),
        period: Number.parseInt(String(ts.period ?? '0').trim(), 10) || 0,
      },
    ])
  )

  const violations = []

  for (const c of active) {
    const p = c.params || {}
    const label = c.label || c.type

    if (c.type === 'teacher_unavailable') {
      const pSet = new Set(p.periods || [])
      for (const r of rows) {
        const ts = timeslots.get(String(r.timeslot_id))
        if (!ts || ts.day !== p.day) continue
        if (pSet.size > 0 && !pSet.has(ts.period)) continue
        const tid = String(r.teacher_id)
        const role = String(teachers.get(tid)?.role || '').trim()
        if ((p.teacherId && tid === p.teacherId) || (p.role && role === p.role)) {
          violations.push(`[${label}] ครู ${tid} ถูกจัดสอนใน ${ts.day} คาบ ${ts.period} (กลุ่ม ${r.group_id} วิชา ${r.subject_id})`)
        }
      }
    } else if (c.type === 'room_unavailable') {
      const pSet = new Set(p.periods || [])
      for (const r of rows) {
        const ts = timeslots.get(String(r.timeslot_id))
        if (!ts || ts.day !== p.day) continue
        if (pSet.size > 0 && !pSet.has(ts.period)) continue
        if (String(r.room_id) === p.roomId) {
          violations.push(`[${label}] ห้อง ${r.room_id} ถูกใช้งานใน ${ts.day} คาบ ${ts.period} (กลุ่ม ${r.group_id} วิชา ${r.subject_id})`)
        }
      }
    } else if (c.type === 'group_unavailable') {
      const pSet = new Set(p.periods || [])
      for (const r of rows) {
        const ts = timeslots.get(String(r.timeslot_id))
        if (!ts || ts.day !== p.day) continue
        if (pSet.size > 0 && !pSet.has(ts.period)) continue
        if (String(r.group_id) === p.groupId) {
          violations.push(`[${label}] กลุ่ม ${r.group_id} ถูกจัดเรียนใน ${ts.day} คาบ ${ts.period} (วิชา ${r.subject_id})`)
        }
      }
    } else if (c.type === 'pin_slot') {
      const matched = rows.filter(
        (r) => String(r.subject_id) === p.subjectId && (!p.groupId || String(r.group_id) === p.groupId)
      )
      const byGroup = new Map()
      for (const r of matched) {
        const gid = String(r.group_id)
        if (!byGroup.has(gid)) byGroup.set(gid, [])
        byGroup.get(gid).push(r)
      }
      for (const [gid, gRows] of byGroup.entries()) {
        const gSlots = gRows
          .map((r) => ({ r, ts: timeslots.get(String(r.timeslot_id)) }))
          .filter((x) => x.ts)
          .sort((a, b) => a.ts.period - b.ts.period)
        if (p.day && gSlots.some((x) => x.ts.day !== p.day)) {
          violations.push(`[${label}] กลุ่ม ${gid} วิชา ${p.subjectId} ไม่ได้จัดในวัน ${p.day}`)
        }
        if (p.periods?.length) {
          const allowed = new Set(p.periods)
          if (gSlots.some((x) => !allowed.has(x.ts.period))) {
            violations.push(`[${label}] กลุ่ม ${gid} วิชา ${p.subjectId} ไม่ได้อยู่ในคาบ ${p.periods.join(',')}`)
          }
        } else if (p.startPeriod) {
          const minP = gSlots[0]?.ts?.period
          if (minP !== p.startPeriod) {
            violations.push(`[${label}] กลุ่ม ${gid} วิชา ${p.subjectId} ไม่ได้เริ่มที่คาบ ${p.startPeriod} (เริ่มที่คาบ ${minP})`)
          }
        }
        if (p.teacherId && gRows.some((r) => String(r.teacher_id) !== p.teacherId)) {
          violations.push(`[${label}] กลุ่ม ${gid} วิชา ${p.subjectId} ไม่ได้สอนโดยครู ${p.teacherId}`)
        }
        if (p.roomId && gRows.some((r) => String(r.room_id) !== p.roomId)) {
          violations.push(`[${label}] กลุ่ม ${gid} วิชา ${p.subjectId} ไม่ได้ใช้ห้อง ${p.roomId}`)
        }
      }
    } else if (c.type === 'max_periods_per_day') {
      const counts = new Map()
      for (const r of rows) {
        const ts = timeslots.get(String(r.timeslot_id))
        if (!ts) continue
        if (p.day && ts.day !== p.day) continue
        const matches =
          p.targetType === 'teacher'
            ? String(r.teacher_id) === p.targetId
            : String(r.group_id) === p.targetId
        if (!matches) continue
        counts.set(ts.day, (counts.get(ts.day) || 0) + 1)
      }
      for (const [day, count] of counts.entries()) {
        if (count > p.maxPeriods) {
          violations.push(
            `[${label}] ${p.targetType === 'teacher' ? 'ครู' : 'กลุ่ม'} ${p.targetId} วัน ${day} มี ${count} คาบ (เกินกำหนด ${p.maxPeriods} คาบ/วัน)`
          )
        }
      }
    }
  }

  return {
    activeCount: active.length,
    violations,
    ruleResult: {
      id: 'custom.manual_constraints',
      code: 'CUSTOM',
      nameTh: `เงื่อนไขเพิ่มเติมที่กำหนดเอง (${active.length} ข้อ)`,
      nameEn: `Custom manual constraints (${active.length})`,
      mandatory: false,
      enabled: true,
      passed: violations.length === 0,
      violations: violations.length,
      examples: violations.slice(0, 10),
    },
  }
}
