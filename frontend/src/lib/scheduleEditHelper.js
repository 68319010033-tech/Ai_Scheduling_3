import { dayFullName, dayName, tr } from './preferences'

export function dayLabel(day) {
  return dayName(day)
}

export function dayLongLabel(day) {
  return dayFullName(day)
}

/**
 * แปลงรายการเลขคาบเป็นข้อความอ่านง่าย เช่น [1,2,3] -> "1–3", [4,6] -> "4, 6"
 */
export function formatPeriods(periods) {
  const sorted = [...new Set((periods ?? []).map(Number).filter(Number.isFinite))].sort((a, b) => a - b)
  if (!sorted.length) return ''
  const ranges = []
  let start = sorted[0]
  let end = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i]
    } else {
      ranges.push(start === end ? String(start) : `${start}–${end}`)
      start = end = sorted[i]
    }
  }
  ranges.push(start === end ? String(start) : `${start}–${end}`)
  return ranges.join(', ')
}

/**
 * หาบล็อกที่อยู่ติดกันและสามารถรวม (merge) กับ targetBlock ได้
 * เงื่อนไขเดียวกับ backend/src/lib/scheduleEditor.js: กลุ่ม วิชา ครู วันเดียวกัน และคาบติดกัน (หรือเชื่อม P4 -> P6)
 */
export function findMergeableBlocks(events, targetBlock) {
  if (!Array.isArray(events) || !targetBlock?.event_id) return []
  const targetPeriods = (targetBlock.periods ?? []).map(Number).sort((a, b) => a - b)
  if (!targetPeriods.length) return []
  const tStart = targetPeriods[0]
  const tEnd = targetPeriods[targetPeriods.length - 1]

  return events.filter((ev) => {
    if (!ev?.event_id || String(ev.event_id) === String(targetBlock.event_id)) return false
    if (
      String(ev.group_id) !== String(targetBlock.group_id) ||
      String(ev.subject_id) !== String(targetBlock.subject_id) ||
      String(ev.teacher_id) !== String(targetBlock.teacher_id) ||
      String(ev.day) !== String(targetBlock.day)
    ) return false
    const ps = (ev.periods ?? []).map(Number).sort((a, b) => a - b)
    if (!ps.length) return false
    const oStart = ps[0]
    const oEnd = ps[ps.length - 1]
    const adjacentAfter = oStart === tEnd + 1 || (tEnd === 4 && oStart === 6)
    const adjacentBefore = tStart === oEnd + 1 || (oEnd === 4 && tStart === 6)
    return adjacentAfter || adjacentBefore
  }).sort((a, b) => Math.min(...(a.periods ?? [0])) - Math.min(...(b.periods ?? [0])))
}

/**
 * หา destination ที่เหมาะที่สุดเมื่อผู้ใช้ชี้หรือปล่อยบล็อกลงบนช่อง (day, period)
 * รองรับทั้งการปล่อยที่ช่องเริ่ม และปล่อยภายในขอบเขตหลายคาบของ destination
 */
export function resolveDestinationAtCell(destinations, day, period) {
  if (!Array.isArray(destinations) || !destinations.length) return null
  const p = Number(period)
  const movable = destinations.filter((d) => !d.isCurrent && d.day === day)
  const exactStart = movable.find((d) => Number(d.periods?.[0]) === p)
  if (exactStart) return exactStart
  const covering = movable
    .filter((d) => (d.periods ?? []).some((x) => Number(x) === p))
    .sort((a, b) => Math.abs(Number(a.periods[0]) - p) - Math.abs(Number(b.periods[0]) - p))
  return covering[0] ?? null
}

/**
 * เลือกห้องที่เหมาะที่สุดสำหรับ destination (ในโหมดดูตามห้อง พยายามคงห้องเดิมที่เปิดดูอยู่ถ้าว่าง)
 */
export function pickRoomForDestination(destination, { mode, selectedEntity, preferredRoomId } = {}) {
  const rooms = destination?.availableRooms ?? []
  if (preferredRoomId && rooms.some((r) => String(r.room_id) === String(preferredRoomId))) {
    return String(preferredRoomId)
  }
  if (mode === 'room' && selectedEntity && rooms.some((r) => String(r.room_id) === String(selectedEntity))) {
    return String(selectedEntity)
  }
  return destination?.preferredRoomId ?? rooms[0]?.room_id ?? ''
}

/**
 * อธิบายเหตุผลว่าเหตุใดช่องว่าง (day, period) จึงรับบล็อกที่กำลังย้ายไม่ได้ (รองรับไทย/อังกฤษ)
 */
export function explainBlockedSlot({ block, day, period, rows, tables, rules }) {
  if (!block) return ''
  const length = Number(block.length ?? block.timeslot_ids?.length ?? 1)
  const startP = Number(period)
  const slots = tables.timeslot ?? []
  const byDayPeriod = new Map(slots.map((s) => [`${s.day}|${Number(s.period)}`, s]))
  const teachers = new Map((tables.teacher ?? []).map((t) => [String(t.teacher_id), t]))
  const rooms = tables.room ?? []
  const groups = new Map((tables.student_group ?? []).map((g) => [String(g.group_id), g]))
  const subjects = new Map((tables.subject ?? []).map((s) => [String(s.subject_id), s]))

  const windowSlots = []
  for (let offset = 0; offset < length; offset++) {
    const p = startP + offset
    const ts = byDayPeriod.get(`${day}|${p}`)
    if (!ts) {
      return tr(
        `คาบต่อเนื่องไม่พอ: บล็อกนี้ยาว ${length} คาบ ไม่สามารถเริ่มที่${dayLabel(day)} คาบ ${startP} ได้`,
        `Insufficient contiguous periods: a ${length}-period block cannot start on ${dayLabel(day)} period ${startP}`
      )
    }
    if (Number(ts.period) === 5) {
      return tr(
        `H2 คาบพักกลางวัน: บล็อกยาว ${length} คาบจะชนหรือข้ามคาบ 5 (12:00–13:00 น.)`,
        `H2 Lunch Break: a ${length}-period block would hit or cross period 5 (12:00–13:00)`
      )
    }
    windowSlots.push(ts)
  }

  if (rules?.D && block.subject_id === 'ACT01') {
    const desc = windowSlots.map((s) => `${s.day}:P${Number(s.period)}`).join(',')
    if (desc !== 'Wed:P8,Wed:P9') {
      return tr(
        'เงื่อนไข D (กิจกรรม): วิชา ACT01 ต้องจัดในวันพุธ คาบ 8–9 ต่อเนื่องเท่านั้น',
        'Rule D (Activity): ACT01 must be scheduled consecutively on Wed periods 8–9'
      )
    }
  }

  const teacher = teachers.get(String(block.teacher_id))
  const teacherLabel = teacher?.teacher_name ? `${block.teacher_id} (${teacher.teacher_name})` : block.teacher_id
  if (rules?.B && teacher?.role === 'Leader') {
    if (windowSlots.some((s) => s.day === 'Tue' && Number(s.period) === 8)) {
      return tr(
        `เงื่อนไข B (ประชุมหัวหน้า): ครู ${teacherLabel} มีประชุมวันอังคาร คาบ 8`,
        `Rule B (Leader Meeting): Teacher ${teacherLabel} is blocked on Tue period 8`
      )
    }
  }

  const currentSlotSet = new Set((block.timeslot_ids ?? []).map(String))
  const otherRows = rows.filter((r) => {
    if (block.event_id && r.event_id) return String(r.event_id) !== String(block.event_id)
    return !(
      String(r.group_id) === String(block.group_id) &&
      String(r.subject_id) === String(block.subject_id) &&
      String(r.teacher_id) === String(block.teacher_id) &&
      currentSlotSet.has(String(r.timeslot_id))
    )
  })

  for (const ts of windowSlots) {
    const tsid = String(ts.timeslot_id)
    const gConflict = otherRows.find((r) => String(r.group_id) === String(block.group_id) && String(r.timeslot_id) === tsid)
    if (gConflict) {
      return tr(
        `H3 กลุ่มเรียนชน: กลุ่ม ${block.group_id} เรียนวิชา ${gConflict.subject_id} (ครู ${gConflict.teacher_id}, ห้อง ${gConflict.room_id}) อยู่แล้วใน${dayLabel(day)} คาบ ${ts.period}`,
        `H3 Group Conflict: Group ${block.group_id} already has ${gConflict.subject_id} (Teacher ${gConflict.teacher_id}, Room ${gConflict.room_id}) on ${dayLabel(day)} P${ts.period}`
      )
    }
    const tConflict = otherRows.find((r) => String(r.teacher_id) === String(block.teacher_id) && String(r.timeslot_id) === tsid)
    if (tConflict) {
      return tr(
        `H4 ครูสอนชน: ครู ${teacherLabel} สอนกลุ่ม ${tConflict.group_id} วิชา ${tConflict.subject_id} (ห้อง ${tConflict.room_id}) อยู่แล้วใน${dayLabel(day)} คาบ ${ts.period}`,
        `H4 Teacher Conflict: Teacher ${teacherLabel} already teaches ${tConflict.group_id} (${tConflict.subject_id}, Room ${tConflict.room_id}) on ${dayLabel(day)} P${ts.period}`
      )
    }
  }

  const daySlotIds = new Set(slots.filter((s) => s.day === day).map((s) => String(s.timeslot_id)))
  const dayLoad = otherRows.filter((r) => String(r.group_id) === String(block.group_id) && daySlotIds.has(String(r.timeslot_id))).length
  if (dayLoad + length > 10) {
    return tr(
      `H3 เกิน 10 คาบต่อวัน: กลุ่ม ${block.group_id} มีเรียนวัน${dayLabel(day)}อยู่แล้ว ${dayLoad} คาบ`,
      `H3 Daily Limit (>10): Group ${block.group_id} already has ${dayLoad} periods on ${dayLabel(day)}`
    )
  }

  const group = groups.get(String(block.group_id))
  const subject = subjects.get(String(block.subject_id))
  const studentCount = Number(group?.student_count ?? 0)
  const needType = !rules?.A || block.subject_id === 'HR01' || block.subject_id === 'ACT01'
    ? null
    : Number(subject?.practice ?? 0) > 0 ? 'Lab' : 'Theory'

  const eligibleRooms = rooms.filter((rm) => Number(rm.capacity ?? 0) >= studentCount && (!needType || rm.room_type === needType))
  const windowIds = windowSlots.map((s) => String(s.timeslot_id))
  const freeRooms = eligibleRooms.filter((rm) =>
    windowIds.every((tsid) => !otherRows.some((r) => String(r.room_id) === String(rm.room_id) && String(r.timeslot_id) === tsid))
  )
  if (!freeRooms.length) {
    const typeNoteTh = needType ? `ประเภท ${needType} ` : ''
    const typeNoteEn = needType ? `${needType} ` : ''
    return tr(
      `H5/H7 ไม่มีห้องว่าง: ไม่มีห้อง${typeNoteTh}ที่จุ ${studentCount} คนว่างครบทั้ง ${length} คาบใน${dayLabel(day)} คาบ ${formatPeriods(windowSlots.map((s) => s.period))}`,
      `H5/H7 No Free Room: No eligible ${typeNoteEn}room (cap >= ${studentCount}) is free across all ${length} periods on ${dayLabel(day)} P${formatPeriods(windowSlots.map((s) => s.period))}`
    )
  }

  if (rules?.E && block.subject_id !== 'ACT01' && Number(subject?.practice ?? 0) > 0) {
    return tr(
      `เงื่อนไข E (ปฏิบัติต่อเนื่อง): วิชา ${block.subject_id} ต้องอยู่ติดกันเป็นบล็อกเดียวในวันเดียวกัน`,
      `Rule E (Consecutive Practice): ${block.subject_id} must stay in one contiguous block on the same day`
    )
  }

  return tr(
    `ไม่สามารถวางใน${dayLabel(day)} คาบ ${formatPeriods(windowSlots.map((s) => s.period))} ได้เนื่องจากขัดเงื่อนไขตารางเรียน`,
    `Cannot place on ${dayLabel(day)} P${formatPeriods(windowSlots.map((s) => s.period))} due to timetable constraints`
  )
}
