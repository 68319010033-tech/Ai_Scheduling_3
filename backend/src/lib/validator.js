import { MANDATORY_RULES, OPTIONAL_RULES } from './rulesCatalog.js'
import { validateCustomConstraintsRows } from './customConstraints.js'

function toInt(v) {
  const n = Number.parseInt(String(v ?? '').trim(), 10)
  return Number.isNaN(n) ? 0 : n
}

function makeRuleResult(meta, enabled, violations) {
  return {
    id: meta.id,
    code: meta.code,
    nameTh: meta.nameTh,
    nameEn: meta.nameEn,
    mandatory: Boolean(meta.mandatory),
    enabled: Boolean(enabled),
    passed: enabled ? violations.length === 0 : true,
    violations: enabled ? violations.length : 0,
    examples: enabled ? violations.slice(0, 10) : [],
  }
}

/**
 * Independently verify every period row of a schedule against AI60-03 H1-H8 and enabled A-E rules.
 */
export function validateScheduleRows({
  tables,
  decisions = {},
  rulesMap = {},
  customConstraints = [],
  rows = [],
}) {
  const teachers = new Map(
    (tables?.teacher?.rows || []).map((r) => [
      String(r.teacher_id || '').trim(),
      {
        teacher_id: String(r.teacher_id || '').trim(),
        teacher_name: String(r.teacher_name || '').trim(),
        role: String(r.role || '').trim(),
      },
    ])
  )
  const rooms = new Map(
    (tables?.room?.rows || []).map((r) => [
      String(r.room_id || '').trim(),
      {
        room_id: String(r.room_id || '').trim(),
        room_name: String(r.room_name || '').trim(),
        room_type: String(r.room_type || '').trim(),
        capacity: toInt(r.capacity),
      },
    ])
  )
  const advisorMap = decisions?.advisorMap || {}
  const groups = new Map(
    (tables?.student_group?.rows || []).map((r) => {
      const gid = String(r.group_id || '').trim()
      return [
        gid,
        {
          group_id: gid,
          group_name: String(r.group_name || '').trim(),
          student_count: toInt(r.student_count),
          advisor: String(advisorMap[gid] || r.advisor || '').trim(),
        },
      ]
    })
  )
  const subjects = new Map(
    (tables?.subject?.rows || []).map((r) => {
      const sid = String(r.subject_id || '').trim()
      const theory = toInt(r.theory)
      const practice = toInt(r.practice)
      return [
        sid,
        {
          subject_id: sid,
          subject_name: String(r.subject_name || '').trim(),
          theory,
          practice,
          total: theory + practice,
        },
      ]
    })
  )
  const timeslots = new Map(
    (tables?.timeslot?.rows || []).map((r) => [
      String(r.timeslot_id || '').trim(),
      {
        timeslot_id: String(r.timeslot_id || '').trim(),
        day: String(r.day || '').trim(),
        period: toInt(r.period),
        start: String(r.start || '').trim(),
        end: String(r.end || '').trim(),
      },
    ])
  )

  const teachSet = new Set(
    (tables?.teach?.rows || []).map(
      (r) => `${String(r.teacher_id || '').trim()}::${String(r.subject_id || '').trim()}`
    )
  )

  const expectedRegPeriods = new Map()
  for (const r of tables?.register?.rows || []) {
    const gid = String(r.group_id || '').trim()
    const sid = String(r.subject_id || '').trim()
    const subj = subjects.get(sid)
    if (gid && sid && subj) {
      expectedRegPeriods.set(`${gid}::${sid}`, subj.total)
    }
  }

  const vH1 = []
  const vH2 = []
  const vH3 = []
  const vH4 = []
  const vH5 = []
  const vH6 = []
  const vH7 = []
  const vH8 = []
  const vA = []
  const vB = []
  const vC = []
  const vD = []
  const vE = []

  const regCounts = new Map()
  const regRows = new Map()
  const groupSlotSeen = new Map()
  const teacherSlotSeen = new Map()
  const roomSlotSeen = new Map()
  const groupDayCounts = new Map()

  rows.forEach((rawRow, idx) => {
    const gid = String(rawRow?.group_id ?? '').trim()
    const tsid = String(rawRow?.timeslot_id ?? '').trim()
    const sid = String(rawRow?.subject_id ?? '').trim()
    const tid = String(rawRow?.teacher_id ?? '').trim()
    const rid = String(rawRow?.room_id ?? '').trim()

    const group = groups.get(gid)
    const slot = timeslots.get(tsid)
    const subj = subjects.get(sid)
    const teacher = teachers.get(tid)
    const room = rooms.get(rid)

    // H8: Valid references
    if (!group || !slot || !subj || !teacher || !room) {
      const missing = []
      if (!group) missing.push(`group_id=${gid || '(ว่าง)'}`)
      if (!slot) missing.push(`timeslot_id=${tsid || '(ว่าง)'}`)
      if (!subj) missing.push(`subject_id=${sid || '(ว่าง)'}`)
      if (!teacher) missing.push(`teacher_id=${tid || '(ว่าง)'}`)
      if (!room) missing.push(`room_id=${rid || '(ว่าง)'}`)
      vH8.push(`แถว #${idx + 1}: พบรหัสไม่อยู่ในข้อมูลต้นทาง (${missing.join(', ')})`)
    }

    // Track registration rows
    const regKey = `${gid}::${sid}`
    regCounts.set(regKey, (regCounts.get(regKey) || 0) + 1)
    if (!regRows.has(regKey)) regRows.set(regKey, [])
    regRows.get(regKey).push({ gid, tsid, sid, tid, rid, slot, idx })

    // H2: No lunch period (period 5)
    if (slot && slot.period === 5) {
      vH2.push(`กลุ่ม ${gid} วิชา ${sid} ถูกจัดลงคาบพักกลางวัน (${slot.day} คาบ 5 / timeslot ${tsid})`)
    }

    // H3: No group overlap + <= 10 periods/day
    const gsKey = `${gid}::${tsid}`
    if (groupSlotSeen.has(gsKey)) {
      vH3.push(`กลุ่ม ${gid} เรียนซ้อนกันที่ timeslot ${tsid} (${groupSlotSeen.get(gsKey)} และ ${sid})`)
    } else {
      groupSlotSeen.set(gsKey, sid)
    }
    if (slot) {
      const gdKey = `${gid}::${slot.day}`
      groupDayCounts.set(gdKey, (groupDayCounts.get(gdKey) || 0) + 1)
    }

    // H4: No teacher overlap
    const tsKey = `${tid}::${tsid}`
    if (teacherSlotSeen.has(tsKey)) {
      vH4.push(`ครู ${tid} สอนซ้อนกันที่ timeslot ${tsid} (${teacherSlotSeen.get(tsKey)} และ ${gid})`)
    } else {
      teacherSlotSeen.set(tsKey, gid)
    }

    // H5: No room overlap (no shared/merged groups)
    const rsKey = `${rid}::${tsid}`
    if (roomSlotSeen.has(rsKey)) {
      vH5.push(`ห้อง ${rid} ถูกใช้ซ้อนกันที่ timeslot ${tsid} (${roomSlotSeen.get(rsKey)} และ ${gid})`)
    } else {
      roomSlotSeen.set(rsKey, gid)
    }

    // H6: Eligible teacher
    if (tid && sid && !teachSet.has(`${tid}::${sid}`)) {
      vH6.push(`ครู ${tid} ไม่มีสิทธิ์สอนวิชา ${sid} ตาม teach.csv (กลุ่ม ${gid}, timeslot ${tsid})`)
    }

    // H7: Room capacity >= student_count
    if (group && room && room.capacity < group.student_count) {
      vH7.push(
        `ห้อง ${rid} (ความจุ ${room.capacity}) ไม่เพียงพอสำหรับกลุ่ม ${gid} (${group.student_count} คน) ในวิชา ${sid}`
      )
    }

    // Optional A: Room type match
    if (rulesMap['room.type_match'] && subj && room && sid !== 'HR01' && sid !== 'ACT01') {
      const expectedType = subj.practice > 0 ? 'Lab' : 'Theory'
      if (room.room_type !== expectedType) {
        vA.push(
          `กลุ่ม ${gid} วิชา ${sid} (practice=${subj.practice}) ต้องใช้ห้อง ${expectedType} แต่จัดห้อง ${rid} (${room.room_type})`
        )
      }
    }

    // Optional B: Leader meeting Tue P8
    if (
      rulesMap['teacher.leader_meeting'] &&
      teacher &&
      slot &&
      teacher.role === 'Leader' &&
      slot.day === 'Tue' &&
      slot.period === 8
    ) {
      vB.push(`ครูหัวหน้า ${tid} ถูกจัดสอนวันอังคาร คาบ 8 (กลุ่ม ${gid}, วิชา ${sid})`)
    }

    // Optional C: Homeroom HR01 by group advisor
    if (rulesMap['class.homeroom'] && sid === 'HR01' && group) {
      if (tid !== group.advisor) {
        vC.push(`HR01 ของกลุ่ม ${gid} ต้องสอนโดยครูที่ปรึกษา ${group.advisor} แต่จัดเป็นครู ${tid}`)
      }
    }
  })

  // H3 daily limit <= 10
  for (const [gdKey, count] of groupDayCounts.entries()) {
    if (count > 10) {
      const [gid, day] = gdKey.split('::')
      vH3.push(`กลุ่ม ${gid} วัน ${day} เรียนเกิน 10 คาบ (${count} คาบ)`)
    }
  }

  // H1: Complete workload & no extra unregistered subjects
  for (const [regKey, expected] of expectedRegPeriods.entries()) {
    const actual = regCounts.get(regKey) || 0
    if (actual !== expected) {
      const [gid, sid] = regKey.split('::')
      vH1.push(`กลุ่ม ${gid} วิชา ${sid} ต้องจัด ${expected} คาบ แต่จัดได้ ${actual} คาบ`)
    }
  }
  for (const [regKey, actual] of regCounts.entries()) {
    if (!expectedRegPeriods.has(regKey)) {
      const [gid, sid] = regKey.split('::')
      vH1.push(`กลุ่ม ${gid} มีวิชา ${sid} (${actual} คาบ) ที่ไม่ได้ลงทะเบียนใน register.csv`)
    }
  }

  // Optional D: ACT01 Wed P8-P9 consecutive, same teacher & room
  if (rulesMap['time.activity_lock']) {
    for (const [regKey] of expectedRegPeriods.entries()) {
      const [gid, sid] = regKey.split('::')
      if (sid !== 'ACT01') continue
      const assigned = regRows.get(regKey) || []
      const slotsDesc = assigned
        .map((r) => (r.slot ? `${r.slot.day}:P${r.slot.period}` : 'INVALID'))
        .sort()
      const teachersUsed = new Set(assigned.map((r) => r.tid))
      const roomsUsed = new Set(assigned.map((r) => r.rid))

      if (assigned.length !== 2 || slotsDesc.join(',') !== 'Wed:P8,Wed:P9') {
        vD.push(`กลุ่ม ${gid} วิชา ACT01 ต้องอยู่วันพุธ คาบ 8–9 แต่จัดไว้ที่ [${slotsDesc.join(', ')}]`)
      } else if (teachersUsed.size !== 1 || roomsUsed.size !== 1) {
        vD.push(
          `กลุ่ม ${gid} วิชา ACT01 ต้องใช้ครูและห้องเดิมตลอด 2 คาบ (ครู: ${[...teachersUsed].join(',')}, ห้อง: ${[...roomsUsed].join(',')})`
        )
      }
    }
  }

  // Optional E: Consecutive practice blocks (practice > 0, excluding ACT01)
  if (rulesMap['block.consecutive_practice']) {
    for (const [regKey, expected] of expectedRegPeriods.entries()) {
      const [gid, sid] = regKey.split('::')
      const subj = subjects.get(sid)
      if (!subj || subj.practice <= 0 || sid === 'ACT01') continue

      const assigned = regRows.get(regKey) || []
      if (assigned.length !== expected) {
        vE.push(`กลุ่ม ${gid} วิชา ${sid} จัดไม่ครบ ${expected} คาบ (จัดได้ ${assigned.length})`)
        continue
      }
      if (assigned.some((r) => !r.slot)) {
        vE.push(`กลุ่ม ${gid} วิชา ${sid} มีช่วงเวลาที่ไม่ถูกต้อง`)
        continue
      }

      const days = new Set(assigned.map((r) => r.slot.day))
      const teachersUsed = new Set(assigned.map((r) => r.tid))
      const roomsUsed = new Set(assigned.map((r) => r.rid))
      const periods = assigned.map((r) => r.slot.period).sort((a, b) => a - b)

      const isConsecutive = periods.every((p, i) => i === 0 || p === periods[i - 1] + 1)
      const hitsLunch = periods.includes(5)

      if (days.size !== 1 || !isConsecutive || hitsLunch) {
        vE.push(
          `กลุ่ม ${gid} วิชา ${sid} ต้องจัดเป็นบล็อกต่อเนื่องวันเดียวไม่ข้ามพัก (พบวัน ${[...days].join(',')} คาบ ${periods.join(',')})`
        )
      } else if (teachersUsed.size !== 1 || roomsUsed.size !== 1) {
        vE.push(
          `กลุ่ม ${gid} วิชา ${sid} ต้องใช้ครูและห้องเดิมตลอดบล็อก (ครู: ${[...teachersUsed].join(',')}, ห้อง: ${[...roomsUsed].join(',')})`
        )
      }
    }
  }

  const mandatoryViolations = {
    'hard.complete_workload': vH1,
    'hard.no_lunch_period': vH2,
    'hard.no_group_overlap': vH3,
    'hard.no_teacher_overlap': vH4,
    'hard.no_room_overlap': vH5,
    'hard.eligible_teacher': vH6,
    'hard.room_capacity': vH7,
    'hard.valid_references': vH8,
  }

  const optionalViolations = {
    'room.type_match': vA,
    'teacher.leader_meeting': vB,
    'class.homeroom': vC,
    'time.activity_lock': vD,
    'block.consecutive_practice': vE,
  }

  const customCheck = validateCustomConstraintsRows({
    constraints: customConstraints,
    tables,
    rows,
  })

  const ruleResults = [
    ...MANDATORY_RULES.map((m) => makeRuleResult(m, true, mandatoryViolations[m.id] || [])),
    ...OPTIONAL_RULES.map((m) =>
      makeRuleResult(m, Boolean(rulesMap[m.id]), optionalViolations[m.id] || [])
    ),
    ...(customCheck.ruleResult ? [customCheck.ruleResult] : []),
  ]

  const totalViolations = ruleResults.reduce((sum, r) => sum + (r.enabled ? r.violations : 0), 0)
  const expectedTotalPeriods = [...expectedRegPeriods.values()].reduce((a, b) => a + b, 0)

  return {
    valid: totalViolations === 0,
    totalViolations,
    expectedPeriods: expectedTotalPeriods,
    actualPeriods: rows.length,
    rules: ruleResults,
    checkedAt: new Date().toISOString(),
  }
}

/**
 * Compute teacher workload, room utilization, and per-group daily distribution KPIs.
 */
export function computeScheduleAnalytics({ tables, rows = [] }) {
  const teachers = tables?.teacher?.rows || []
  const rooms = tables?.room?.rows || []
  const groups = tables?.student_group?.rows || []
  const timeslots = tables?.timeslot?.rows || []

  const slotMap = new Map(
    timeslots.map((s) => [
      String(s.timeslot_id || '').trim(),
      { day: String(s.day || '').trim(), period: toInt(s.period) },
    ])
  )
  const availableSlots = timeslots.filter((s) => toInt(s.period) !== 5).length || 45

  const tCounts = new Map()
  const tSubjects = new Map()
  const rCounts = new Map()
  const gDays = new Map()

  for (const row of rows) {
    const tid = String(row.teacher_id || '').trim()
    const rid = String(row.room_id || '').trim()
    const gid = String(row.group_id || '').trim()
    const sid = String(row.subject_id || '').trim()
    const slot = slotMap.get(String(row.timeslot_id || '').trim())

    tCounts.set(tid, (tCounts.get(tid) || 0) + 1)
    if (!tSubjects.has(tid)) tSubjects.set(tid, new Set())
    tSubjects.get(tid).add(sid)

    rCounts.set(rid, (rCounts.get(rid) || 0) + 1)

    if (!gDays.has(gid)) gDays.set(gid, {})
    const day = slot?.day || row.day || 'Unknown'
    gDays.get(gid)[day] = (gDays.get(gid)[day] || 0) + 1
  }

  const teacherWorkloads = teachers.map((t) => {
    const tid = String(t.teacher_id || '').trim()
    const periods = tCounts.get(tid) || 0
    return {
      teacherId: tid,
      teacherName: String(t.teacher_name || '').trim(),
      role: String(t.role || '').trim(),
      assignedPeriods: periods,
      utilizationPct: Number(((periods / availableSlots) * 100).toFixed(1)),
      subjectsCount: tSubjects.get(tid)?.size || 0,
    }
  })

  const roomUtilization = rooms.map((r) => {
    const rid = String(r.room_id || '').trim()
    const used = rCounts.get(rid) || 0
    return {
      roomId: rid,
      roomName: String(r.room_name || '').trim(),
      roomType: String(r.room_type || '').trim(),
      capacity: toInt(r.capacity),
      usedPeriods: used,
      availableSlots,
      utilizationPct: Number(((used / availableSlots) * 100).toFixed(1)),
    }
  })

  const groupDailyLoads = groups.map((g) => {
    const gid = String(g.group_id || '').trim()
    const byDay = gDays.get(gid) || {}
    const total = Object.values(byDay).reduce((a, b) => a + b, 0)
    return {
      groupId: gid,
      groupName: String(g.group_name || '').trim(),
      studentCount: toInt(g.student_count),
      totalPeriods: total,
      byDay,
    }
  })

  const tLoads = teacherWorkloads.map((t) => t.assignedPeriods)
  const totalRoomSlots = rooms.length * availableSlots
  const overallRoomUtilPct =
    totalRoomSlots > 0 ? Number(((rows.length / totalRoomSlots) * 100).toFixed(1)) : 0

  return {
    totalPeriods: rows.length,
    availableSlotsPerWeek: availableSlots,
    teacherSummary: {
      activeTeachers: tLoads.filter((n) => n > 0).length,
      totalTeachers: teachers.length,
      minLoad: tLoads.length ? Math.min(...tLoads) : 0,
      maxLoad: tLoads.length ? Math.max(...tLoads) : 0,
      avgLoad: tLoads.length
        ? Number((tLoads.reduce((a, b) => a + b, 0) / tLoads.length).toFixed(2))
        : 0,
    },
    roomSummary: {
      totalRooms: rooms.length,
      overallUtilizationPct: overallRoomUtilPct,
    },
    teacherWorkloads,
    roomUtilization,
    groupDailyLoads,
  }
}
