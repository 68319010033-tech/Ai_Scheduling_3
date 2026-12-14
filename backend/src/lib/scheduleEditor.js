import { AppError } from './errors.js'
import { DAY_ORDER } from './datasetService.js'
import { ruleIdsToMap } from './rulesCatalog.js'
import { computeScheduleAnalytics, validateScheduleRows } from './validator.js'

function toInt(v, fallback = 0) {
  const n = Number.parseInt(String(v ?? '').trim(), 10)
  return Number.isNaN(n) ? fallback : n
}

function buildLookups(tables = {}, decisions = {}) {
  const teachers = new Map()
  for (const r of tables.teacher?.rows || []) {
    const id = String(r.teacher_id || '').trim()
    if (id) {
      teachers.set(id, {
        teacher_id: id,
        teacher_name: String(r.teacher_name || '').trim(),
        role: String(r.role || '').trim(),
      })
    }
  }

  const rooms = new Map()
  for (const r of tables.room?.rows || []) {
    const id = String(r.room_id || '').trim()
    if (id) {
      rooms.set(id, {
        room_id: id,
        room_name: String(r.room_name || '').trim(),
        room_type: String(r.room_type || '').trim(),
        capacity: toInt(r.capacity),
      })
    }
  }

  const advisorMap = decisions?.advisorMap || {}
  const groups = new Map()
  for (const r of tables.student_group?.rows || []) {
    const id = String(r.group_id || '').trim()
    if (id) {
      groups.set(id, {
        group_id: id,
        group_name: String(r.group_name || '').trim(),
        student_count: toInt(r.student_count),
        advisor: String(advisorMap[id] || r.advisor || '').trim(),
      })
    }
  }

  const subjects = new Map()
  for (const r of tables.subject?.rows || []) {
    const id = String(r.subject_id || '').trim()
    if (id) {
      const theory = toInt(r.theory)
      const practice = toInt(r.practice)
      subjects.set(id, {
        subject_id: id,
        subject_name: String(r.subject_name || '').trim(),
        theory,
        practice,
        total: theory + practice,
      })
    }
  }

  const timeslotsById = new Map()
  const timeslotsByDayPeriod = new Map()
  const timeslotsOrdered = []
  for (const r of tables.timeslot?.rows || []) {
    const id = String(r.timeslot_id || '').trim()
    const day = String(r.day || '').trim()
    const period = toInt(r.period)
    if (!id || !day || period <= 0) continue
    const item = {
      timeslot_id: id,
      day,
      period,
      start: String(r.start || '').trim(),
      end: String(r.end || '').trim(),
    }
    timeslotsById.set(id, item)
    timeslotsByDayPeriod.set(`${day}::${period}`, item)
    timeslotsOrdered.push(item)
  }

  timeslotsOrdered.sort((a, b) => {
    const da = DAY_ORDER.indexOf(a.day)
    const db = DAY_ORDER.indexOf(b.day)
    const dayCmp = (da === -1 ? 999 : da) - (db === -1 ? 999 : db) || a.day.localeCompare(b.day)
    return dayCmp !== 0 ? dayCmp : a.period - b.period
  })

  const teachSet = new Set(
    (tables.teach?.rows || []).map(
      (r) => `${String(r.teacher_id || '').trim()}::${String(r.subject_id || '').trim()}`
    )
  )

  return {
    teachers,
    rooms,
    groups,
    subjects,
    timeslotsById,
    timeslotsByDayPeriod,
    timeslotsOrdered,
    teachSet,
  }
}

/**
 * Rebuild canonical period rows directly from schedule events (single source of truth).
 */
export function buildRowsFromEvents(events, timeslotsById) {
  const rows = []
  for (const ev of events) {
    const groupIds =
      Array.isArray(ev.group_ids) && ev.group_ids.length > 0 ? ev.group_ids : [ev.group_id]
    const slotIds = Array.isArray(ev.timeslot_ids) ? ev.timeslot_ids : []

    for (const gid of groupIds) {
      for (const tsid of slotIds) {
        const ts = timeslotsById.get(String(tsid))
        rows.push({
          group_id: String(gid),
          timeslot_id: String(tsid),
          subject_id: String(ev.subject_id),
          teacher_id: String(ev.teacher_id),
          room_id: String(ev.room_id),
          day: ts?.day || ev.day || '',
          period: ts?.period ?? 0,
          event_id: String(ev.event_id),
        })
      }
    }
  }

  rows.sort((a, b) => {
    const gCmp = a.group_id.localeCompare(b.group_id)
    if (gCmp !== 0) return gCmp
    return toInt(a.timeslot_id) - toInt(b.timeslot_id)
  })
  return rows
}

function getEligibleRoomsForEvent({ event, lookups, rulesMap }) {
  const group = lookups.groups.get(String(event.group_id))
  const subj = lookups.subjects.get(String(event.subject_id))
  if (!group || !subj) return []

  const needType =
    !rulesMap['room.type_match'] ||
    event.subject_id === 'HR01' ||
    event.subject_id === 'ACT01'
      ? null
      : subj.practice > 0
        ? 'Lab'
        : 'Theory'

  return [...lookups.rooms.values()]
    .filter((rm) => rm.capacity >= group.student_count && (!needType || rm.room_type === needType))
    .sort((a, b) => a.capacity - b.capacity || a.room_id.localeCompare(b.room_id))
}

function normalizeEventTiming(ev, slotIds, lookups) {
  const resolvedSlots = slotIds.map((id) => {
    const ts = lookups.timeslotsById.get(String(id))
    if (!ts) {
      throw new AppError(400, 'INVALID_TIMESLOT', `ไม่พบช่วงเวลา timeslot_id "${id}"`)
    }
    return ts
  })

  resolvedSlots.sort((a, b) => {
    const da = DAY_ORDER.indexOf(a.day)
    const db = DAY_ORDER.indexOf(b.day)
    const dayCmp = (da === -1 ? 999 : da) - (db === -1 ? 999 : db) || a.day.localeCompare(b.day)
    return dayCmp !== 0 ? dayCmp : a.period - b.period
  })

  return {
    ...ev,
    day: resolvedSlots[0]?.day || ev.day,
    periods: resolvedSlots.map((s) => s.period),
    timeslot_ids: resolvedSlots.map((s) => s.timeslot_id),
    length: resolvedSlots.length,
  }
}

/**
 * Find all valid destination slot sequences + rooms for moving a block,
 * verifying each offered destination against the exact same rules used by validator.js.
 */
export function findAvailableSlots({ schedule, blockId, requestedLength, teacherId, roomId }) {
  const tables = schedule.datasetSnapshot?.tables || {}
  const decisions = schedule.datasetSnapshot?.decisions || {}
  const rulesMap = ruleIdsToMap(schedule.enabledRuleIds)
  const lookups = buildLookups(tables, decisions)

  const events = structuredClone(schedule.events || [])
  const targetIdx = events.findIndex((e) => String(e.event_id) === String(blockId))
  if (targetIdx === -1) {
    throw new AppError(404, 'BLOCK_NOT_FOUND', `ไม่พบคาบเรียน (blockId: ${blockId}) ในตารางนี้`)
  }

  const target = events[targetIdx]
  const length = requestedLength ? toInt(requestedLength, target.length) : target.length
  if (length <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'ความยาวคาบ (length) ต้องมากกว่า 0')
  }

  const effectiveTeacherId = teacherId ? String(teacherId).trim() : String(target.teacher_id)
  const teacher = lookups.teachers.get(effectiveTeacherId)
  if (!teacher) {
    throw new AppError(400, 'INVALID_TEACHER', `ไม่พบรหัสครู "${effectiveTeacherId}"`)
  }
  if (!lookups.teachSet.has(`${effectiveTeacherId}::${target.subject_id}`)) {
    throw new AppError(
      400,
      'TEACHER_NOT_ELIGIBLE',
      `ครู ${effectiveTeacherId} ไม่มีสิทธิ์สอนวิชา ${target.subject_id}`
    )
  }

  const group = lookups.groups.get(String(target.group_id))
  if (rulesMap['class.homeroom'] && target.subject_id === 'HR01' && group && effectiveTeacherId !== group.advisor) {
    return {
      blockId: String(blockId),
      length,
      teacherId: effectiveTeacherId,
      destinations: [],
      notice: `เงื่อนไข C กำหนดให้ HR01 ของกลุ่ม ${target.group_id} ต้องสอนโดยครูที่ปรึกษา ${group.advisor}`,
    }
  }

  // Occupancy maps excluding the target block itself
  const otherEvents = events.filter((_, idx) => idx !== targetIdx)
  const groupBusy = new Set()
  const teacherBusy = new Set()
  const roomBusy = new Set()
  const groupDayCount = new Map()

  for (const ev of otherEvents) {
    for (const tsid of ev.timeslot_ids || []) {
      const ts = lookups.timeslotsById.get(String(tsid))
      groupBusy.add(`${ev.group_id}::${tsid}`)
      teacherBusy.add(`${ev.teacher_id}::${tsid}`)
      roomBusy.add(`${ev.room_id}::${tsid}`)
      if (ts) {
        const k = `${ev.group_id}::${ts.day}`
        groupDayCount.set(k, (groupDayCount.get(k) || 0) + 1)
      }
    }
  }

  // Eligible rooms (respecting H7 + optional A + optional roomId filter)
  let eligibleRooms = getEligibleRoomsForEvent({ event: target, lookups, rulesMap })
  if (roomId) {
    const wanted = String(roomId).trim()
    eligibleRooms = eligibleRooms.filter((r) => r.room_id === wanted)
  }

  const currentSlotsKey = (target.timeslot_ids || []).join(',')
  const destinations = []

  // Enumerate all contiguous non-lunch windows of length `length` on the same day
  for (const startSlot of lookups.timeslotsOrdered) {
    if (startSlot.period === 5) continue

    const windowSlots = []
    let validWindow = true
    for (let offset = 0; offset < length; offset++) {
      const nextSlot = lookups.timeslotsByDayPeriod.get(`${startSlot.day}::${startSlot.period + offset}`)
      if (!nextSlot || nextSlot.period === 5) {
        validWindow = false
        break
      }
      windowSlots.push(nextSlot)
    }
    if (!validWindow) continue

    // Rule D: ACT01 locked to Wed P8-P9 when enabled
    if (rulesMap['time.activity_lock'] && target.subject_id === 'ACT01') {
      const desc = windowSlots.map((s) => `${s.day}:P${s.period}`).join(',')
      if (desc !== 'Wed:P8,Wed:P9') continue
    }

    // H3 daily limit <= 10
    const dayLoad = groupDayCount.get(`${target.group_id}::${startSlot.day}`) || 0
    if (dayLoad + length > 10) continue

    // H3 group free + H4 teacher free + Rule B leader meeting Tue P8
    let conflict = false
    for (const s of windowSlots) {
      if (groupBusy.has(`${target.group_id}::${s.timeslot_id}`)) {
        conflict = true
        break
      }
      if (teacherBusy.has(`${effectiveTeacherId}::${s.timeslot_id}`)) {
        conflict = true
        break
      }
      if (
        rulesMap['teacher.leader_meeting'] &&
        teacher.role === 'Leader' &&
        s.day === 'Tue' &&
        s.period === 8
      ) {
        conflict = true
        break
      }
    }
    if (conflict) continue

    // H5 room free across ALL periods of the window
    const availableRooms = eligibleRooms.filter((rm) =>
      windowSlots.every((s) => !roomBusy.has(`${rm.room_id}::${s.timeslot_id}`))
    )
    if (availableRooms.length === 0) continue

    const slotIds = windowSlots.map((s) => s.timeslot_id)
    const preferredRoom =
      availableRooms.find((r) => r.room_id === String(target.room_id)) || availableRooms[0]

    // Guarantee green destination passes exact independent validator if schedule was already valid
    // (or produces zero new violations on this block's rules)
    const candidateEvents = structuredClone(events)
    candidateEvents[targetIdx] = normalizeEventTiming(
      {
        ...target,
        teacher_id: effectiveTeacherId,
        room_id: preferredRoom.room_id,
      },
      slotIds,
      lookups
    )
    const candidateRows = buildRowsFromEvents(candidateEvents, lookups.timeslotsById)
    const candidateVal = validateScheduleRows({
      tables,
      decisions,
      rulesMap,
      customConstraints: schedule.customConstraints || [],
      rows: candidateRows,
    })

    // Only exclude if the original schedule was valid and this move introduces violations
    const baselineValid = Boolean(schedule.validation?.valid)
    if (baselineValid && !candidateVal.valid) {
      continue
    }

    destinations.push({
      day: startSlot.day,
      periods: windowSlots.map((s) => s.period),
      timeslot_ids: slotIds,
      start: windowSlots[0].start,
      end: windowSlots[windowSlots.length - 1].end,
      isCurrent: slotIds.join(',') === currentSlotsKey,
      preferredRoomId: preferredRoom.room_id,
      availableRooms,
      valid: candidateVal.valid,
    })
  }

  return {
    blockId: String(blockId),
    groupId: String(target.group_id),
    subjectId: String(target.subject_id),
    teacherId: effectiveTeacherId,
    currentRoomId: String(target.room_id),
    currentTimeslotIds: target.timeslot_ids || [],
    length,
    destinations,
  }
}

/**
 * Apply move / swap / split / merge / delete edit action to a schedule clone,
 * independently validate the resulting rows, and compute updated KPIs.
 */
export function applyScheduleEdit({ schedule, payload }) {
  const action = String(payload?.action || '').trim().toLowerCase()
  const dryRun = Boolean(payload?.dryRun)
  const requireValid = Boolean(payload?.requireValid)

  if (!['move', 'swap', 'split', 'merge', 'delete'].includes(action)) {
    throw new AppError(
      400,
      'INVALID_EDIT_ACTION',
      `ไม่รองรับคำสั่งแก้ไข "${action}" (รองรับ move, swap, split, merge, delete)`
    )
  }

  const tables = schedule.datasetSnapshot?.tables || {}
  const decisions = schedule.datasetSnapshot?.decisions || {}
  const rulesMap = ruleIdsToMap(schedule.enabledRuleIds)
  const lookups = buildLookups(tables, decisions)

  const events = structuredClone(schedule.events || [])
  const notices = []

  const findBlockIndex = (id, label = 'blockId') => {
    const key = String(id || '').trim()
    if (!key) {
      throw new AppError(400, 'VALIDATION_ERROR', `กรุณาระบุ ${label}`)
    }
    const idx = events.findIndex((e) => String(e.event_id) === key)
    if (idx === -1) {
      throw new AppError(404, 'BLOCK_NOT_FOUND', `ไม่พบคาบเรียน ${label}="${key}"`)
    }
    return idx
  }

  if (action === 'move') {
    const blockId = payload.blockId ?? payload.eventId
    const idx = findBlockIndex(blockId)
    const target = events[idx]

    let nextSlotIds = payload.timeslotIds || payload.timeslot_ids
    if ((!Array.isArray(nextSlotIds) || nextSlotIds.length === 0) && payload.startTimeslotId) {
      const startTs = lookups.timeslotsById.get(String(payload.startTimeslotId).trim())
      if (!startTs) {
        throw new AppError(400, 'INVALID_TIMESLOT', `ไม่พบช่วงเวลาเริ่มต้น "${payload.startTimeslotId}"`)
      }
      nextSlotIds = []
      for (let offset = 0; offset < target.length; offset++) {
        const s = lookups.timeslotsByDayPeriod.get(`${startTs.day}::${startTs.period + offset}`)
        if (!s) {
          throw new AppError(
            400,
            'INVALID_TIMESLOT_RANGE',
            `ช่วงเวลาต่อเนื่องยาว ${target.length} คาบจาก ${startTs.day} คาบ ${startTs.period} ไม่ครบในตารางเวลา`
          )
        }
        nextSlotIds.push(s.timeslot_id)
      }
    }

    if (!Array.isArray(nextSlotIds) || nextSlotIds.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'กรุณาระบุ timeslotIds หรือ startTimeslotId ปลายทาง')
    }
    if (nextSlotIds.length !== target.length) {
      throw new AppError(
        400,
        'LENGTH_MISMATCH',
        `จำนวนช่วงเวลาปลายทาง (${nextSlotIds.length}) ไม่ตรงกับความยาวของคาบเรียน (${target.length})`
      )
    }

    const nextRoomId = String(payload.roomId ?? payload.room_id ?? target.room_id).trim()
    const nextTeacherId = String(payload.teacherId ?? payload.teacher_id ?? target.teacher_id).trim()

    events[idx] = normalizeEventTiming(
      {
        ...target,
        room_id: nextRoomId,
        teacher_id: nextTeacherId,
      },
      nextSlotIds,
      lookups
    )
    notices.push(`ย้ายคาบ ${target.subject_id} (${target.group_id}) ไปที่ ${events[idx].day} คาบ ${events[idx].periods.join(', ')} ห้อง ${nextRoomId}`)
  } else if (action === 'swap') {
    const idxA = findBlockIndex(payload.blockIdA ?? payload.eventIdA, 'blockIdA')
    const idxB = findBlockIndex(payload.blockIdB ?? payload.eventIdB, 'blockIdB')
    if (idxA === idxB) {
      throw new AppError(400, 'INVALID_SWAP', 'ไม่สามารถสลับคาบเรียนเดียวกันได้')
    }

    const evA = events[idxA]
    const evB = events[idxB]
    if (evA.length !== evB.length) {
      throw new AppError(
        400,
        'SWAP_LENGTH_MISMATCH',
        `ไม่สามารถสลับคาบที่มีความยาวไม่เท่ากัน (${evA.length} คาบ กับ ${evB.length} คาบ)`
      )
    }

    const slotsA = [...evA.timeslot_ids]
    const slotsB = [...evB.timeslot_ids]
    const roomA = String(payload.roomIdA ?? evA.room_id).trim()
    const roomB = String(payload.roomIdB ?? evB.room_id).trim()

    events[idxA] = normalizeEventTiming({ ...evA, room_id: roomA }, slotsB, lookups)
    events[idxB] = normalizeEventTiming({ ...evB, room_id: roomB }, slotsA, lookups)
    notices.push(`สลับเวลาระหว่าง ${evA.subject_id} (${evA.group_id}) และ ${evB.subject_id} (${evB.group_id})`)
  } else if (action === 'split') {
    const blockId = payload.blockId ?? payload.eventId
    const idx = findBlockIndex(blockId)
    const target = events[idx]

    if (target.length < 2) {
      throw new AppError(400, 'CANNOT_SPLIT_UNIT', 'ไม่สามารถแยกคาบเรียนที่มีความยาว 1 คาบได้')
    }

    const splitAt = payload.splitAt
      ? toInt(payload.splitAt)
      : Math.floor(target.length / 2)

    if (splitAt < 1 || splitAt >= target.length) {
      throw new AppError(
        400,
        'INVALID_SPLIT_POINT',
        `ตำแหน่งแยก splitAt ต้องอยู่ระหว่าง 1 ถึง ${target.length - 1}`
      )
    }

    const slots1 = target.timeslot_ids.slice(0, splitAt)
    const slots2 = target.timeslot_ids.slice(splitAt)

    const ev1 = normalizeEventTiming(
      {
        ...target,
        event_id: `${target.event_id}_a`,
        kind: slots1.length === 1 ? 'unit' : target.kind,
      },
      slots1,
      lookups
    )
    const ev2 = normalizeEventTiming(
      {
        ...target,
        event_id: `${target.event_id}_b`,
        kind: slots2.length === 1 ? 'unit' : target.kind,
      },
      slots2,
      lookups
    )

    events.splice(idx, 1, ev1, ev2)
    notices.push(`แยกคาบ ${target.subject_id} (${target.group_id}) ออกเป็น ${ev1.length} + ${ev2.length} คาบ`)
  } else if (action === 'merge') {
    let ids = []
    if (Array.isArray(payload.blockIds) && payload.blockIds.length >= 2) {
      ids = payload.blockIds.map((x) => String(x).trim())
    } else if (payload.blockIdA && payload.blockIdB) {
      ids = [String(payload.blockIdA).trim(), String(payload.blockIdB).trim()]
    } else {
      throw new AppError(400, 'VALIDATION_ERROR', 'กรุณาระบุ blockIdA และ blockIdB หรือ blockIds อย่างน้อย 2 รายการ')
    }

    const uniqueIds = [...new Set(ids)]
    if (uniqueIds.length < 2) {
      throw new AppError(400, 'VALIDATION_ERROR', 'กรุณาระบุคาบเรียนที่แตกต่างกันอย่างน้อย 2 รายการเพื่อรวม')
    }

    const indices = uniqueIds.map((id) => findBlockIndex(id, 'blockId'))
    const blocks = indices.map((i) => events[i])

    // Sort blocks chronologically by earliest period
    blocks.sort((a, b) => Math.min(...(a.periods || [0])) - Math.min(...(b.periods || [0])))

    const first = blocks[0]
    for (let i = 1; i < blocks.length; i++) {
      const prev = blocks[i - 1]
      const cur = blocks[i]
      if (
        String(cur.group_id) !== String(first.group_id) ||
        String(cur.subject_id) !== String(first.subject_id) ||
        String(cur.teacher_id) !== String(first.teacher_id)
      ) {
        throw new AppError(
          400,
          'MERGE_MISMATCH',
          'สามารถรวมได้เฉพาะคาบเรียนที่เป็นกลุ่มเรียน วิชา และครูผู้สอนเดียวกันเท่านั้น'
        )
      }
      if (String(cur.day) !== String(first.day)) {
        throw new AppError(400, 'MERGE_DIFFERENT_DAY', 'สามารถรวมได้เฉพาะคาบเรียนในวันเดียวกันเท่านั้น')
      }

      const prevEnd = Math.max(...(prev.periods || [0]))
      const curStart = Math.min(...(cur.periods || [0]))
      const isDirectlyAdjacent = curStart === prevEnd + 1
      const isLunchBridge = prevEnd === 4 && curStart === 6
      if (!isDirectlyAdjacent && !isLunchBridge) {
        throw new AppError(
          400,
          'MERGE_NOT_ADJACENT',
          `คาบเรียนต้องอยู่ติดกันจึงจะรวมได้ (พบคาบ ${prevEnd} และคาบ ${curStart})`
        )
      }
      if (isLunchBridge) {
        notices.push('รวมคาบเชื่อมช่วงพักกลางวัน (P4 → P6) โดยไม่เพิ่มคาบพัก')
      }
    }

    const mergedSlotIds = blocks.flatMap((b) => b.timeslot_ids || [])
    const mergedRoomId = String(payload.roomId ?? payload.room_id ?? first.room_id).trim()

    const mergedEvent = normalizeEventTiming(
      {
        ...first,
        event_id: `${first.event_id}_m`,
        room_id: mergedRoomId,
        kind: 'merged_block',
      },
      mergedSlotIds,
      lookups
    )

    // Remove merged blocks in descending index order and insert mergedEvent
    const sortedDesc = [...indices].sort((a, b) => b - a)
    for (const i of sortedDesc) {
      events.splice(i, 1)
    }
    events.push(mergedEvent)
    notices.push(`รวม ${blocks.length} คาบของวิชา ${first.subject_id} (${first.group_id}) เป็นบล็อกเดียวในห้อง ${mergedRoomId}`)
  } else if (action === 'delete') {
    const blockId = payload.blockId ?? payload.eventId
    const idx = findBlockIndex(blockId)
    const [removed] = events.splice(idx, 1)
    notices.push(`ลบคาบ ${removed.subject_id} (${removed.group_id}) จำนวน ${removed.length} คาบ`)
  }

  const rows = buildRowsFromEvents(events, lookups.timeslotsById)
  const validation = validateScheduleRows({
    tables,
    decisions,
    rulesMap,
    customConstraints: schedule.customConstraints || [],
    rows,
  })
  const analytics = computeScheduleAnalytics({ tables, rows })

  if (requireValid && !validation.valid) {
    throw new AppError(
      422,
      'SCHEDULE_EDIT_INVALID',
      `การแก้ไขนี้ขัดต่อเงื่อนไขตารางเรียน (${validation.totalViolations} ข้อ)`,
      {
        action,
        totalViolations: validation.totalViolations,
        failedRules: validation.rules.filter((r) => r.enabled && !r.passed),
        validation,
      }
    )
  }

  return {
    action,
    dryRun,
    events,
    rows,
    validation,
    analytics,
    notices,
  }
}
