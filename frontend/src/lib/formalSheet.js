// ตัวช่วยสร้างโครงสร้างข้อมูลตารางเรียน/ตารางสอนแบบทางการ (ไม่มีโลโก้) ใช้ร่วมกันทั้ง Excel, Word และ PDF
import { groupAdvisorInfo } from './timetableSections.js'

const DAY_META = [
  ['Mon', 'วันจันทร์'],
  ['Tue', 'วันอังคาร'],
  ['Wed', 'วันพุธ'],
  ['Thu', 'วันพฤหัสบดี'],
  ['Fri', 'วันศุกร์'],
]

function toNum(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function formatTotal(value) {
  return Number.isInteger(value) ? value : Number(value.toFixed(2))
}

function normalizeTime(start, end) {
  const s = String(start ?? '').trim()
  const e = String(end ?? '').trim()
  return s && e ? `${s}-${e}` : ''
}

/**
 * สร้างโครงสร้างข้อมูลตารางแบบทางการ 1 หน้า (สำหรับกลุ่มเรียน ครู หรือห้อง)
 * ประกอบด้วย: หัวเรื่อง, ข้อมูลด้านซ้าย, ตารางสรุปรายวิชา 2 ฝั่งด้านขวาพร้อมแถวรวม, และกริดตารางรายสัปดาห์
 */
export function buildFormalSheetData({ rows = [], tables = {}, mode = 'group', id = '' }) {
  const slots = tables.timeslot ?? []
  const teacherList = tables.teacher ?? []
  const groupList = tables.student_group ?? []
  const roomList = tables.room ?? []
  const subjectList = tables.subject ?? []

  const slotMap = new Map(slots.map((s) => [String(s.timeslot_id), s]))
  const teacherMap = new Map(teacherList.map((t) => [String(t.teacher_id), t]))
  const groupMap = new Map(groupList.map((g) => [String(g.group_id), g]))
  const roomMap = new Map(roomList.map((r) => [String(r.room_id), r]))
  const subjectMap = new Map(subjectList.map((s) => [String(s.subject_id), s]))

  const entityId = String(id ?? '').trim()
  const keyField = mode === 'teacher' ? 'teacher_id' : mode === 'room' ? 'room_id' : 'group_id'
  const lessons = entityId ? rows.filter((r) => String(r[keyField]) === entityId) : rows

  // 1. หัวเรื่องและข้อมูลด้านซ้าย (ไม่มีโลโก้)
  let title = 'ตารางเรียนนักเรียน นักศึกษา'
  const metaRows = []

  if (mode === 'group') {
    title = 'ตารางเรียนนักเรียน นักศึกษา'
    const group = groupMap.get(entityId)
    const groupLabel = [entityId, group?.group_name].filter(Boolean).join(' ')
    const advisor = groupAdvisorInfo(tables, entityId, lessons)
    const advisorDisplay = advisor?.advisorName || advisor?.advisorId || '—'
    metaRows.push({ label: 'กลุ่มเรียน', value: groupLabel || '—' })
    metaRows.push({ label: 'ครูที่ปรึกษา', value: advisorDisplay })
    if (group?.student_count != null && String(group.student_count).trim() !== '') {
      metaRows.push({ label: 'จำนวน นร.', value: `${group.student_count} คน` })
    }
  } else if (mode === 'teacher') {
    title = 'ตารางสอนครูผู้สอน'
    const teacher = teacherMap.get(entityId)
    const teacherLabel = [entityId, teacher?.teacher_name].filter(Boolean).join(' ')
    const advised = groupList
      .filter((g) => String(g.advisor_id ?? g.advisor ?? '').trim() === entityId)
      .map((g) => g.group_id)
    metaRows.push({ label: 'ครูผู้สอน', value: teacherLabel || '—' })
    if (teacher?.role) metaRows.push({ label: 'ตำแหน่ง', value: teacher.role })
    if (advised.length) metaRows.push({ label: 'ครูที่ปรึกษา', value: advised.join(', ') })
    metaRows.push({ label: 'รวมคาบสอน', value: `${lessons.length} คาบ/สัปดาห์` })
  } else {
    title = 'ตารางการใช้ห้องเรียน'
    const room = roomMap.get(entityId)
    const roomLabel = [entityId, room?.room_name].filter(Boolean).join(' ')
    metaRows.push({ label: 'ห้องเรียน', value: roomLabel || '—' })
    if (room?.room_type) metaRows.push({ label: 'ประเภทห้อง', value: room.room_type })
    if (room?.capacity != null && String(room.capacity).trim() !== '') {
      metaRows.push({ label: 'ความจุห้อง', value: `${room.capacity} ที่นั่ง` })
    }
    metaRows.push({ label: 'รวมคาบใช้', value: `${lessons.length} คาบ/สัปดาห์` })
  }

  // 2. สรุปรายวิชา 2 ฝั่ง (ซ้าย + ขวา) พร้อมแถวรวมที่มุมล่างขวา
  const subjectCounts = new Map()
  for (const lesson of lessons) {
    const sid = String(lesson.subject_id)
    subjectCounts.set(sid, (subjectCounts.get(sid) ?? 0) + 1)
  }

  const subjects = [...subjectCounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sid, count]) => {
      const s = subjectMap.get(sid)
      return {
        subject_id: sid,
        subject_name: s?.subject_name ?? '',
        theory: toNum(s?.theory),
        practice: toNum(s?.practice),
        credit: toNum(s?.credit),
        hours: count,
      }
    })

  const totals = {
    theory: formatTotal(subjects.reduce((acc, s) => acc + s.theory, 0)),
    practice: formatTotal(subjects.reduce((acc, s) => acc + s.practice, 0)),
    credit: formatTotal(subjects.reduce((acc, s) => acc + s.credit, 0)),
    hours: formatTotal(subjects.reduce((acc, s) => acc + s.hours, 0)),
  }

  // คำนวณจำนวนแถวให้ 2 ฝั่งสมดุลและมีช่องมุมล่างขวาสำหรับแถว "รวม" เสมอ
  const summaryRowCount = Math.max(5, Math.ceil((subjects.length + 1) / 2))
  const leftCount = Math.min(subjects.length, summaryRowCount)
  const leftSlice = subjects.slice(0, leftCount)
  const rightSlice = subjects.slice(leftCount)

  const summaryRows = Array.from({ length: summaryRowCount }, (_, index) => ({
    left: leftSlice[index] ?? null,
    right: index < summaryRowCount - 1 ? (rightSlice[index] ?? null) : null,
    isTotalRow: index === summaryRowCount - 1,
  }))

  // 3. คาบเรียนและช่วงเวลา (เรียงตามคาบ 1..N)
  const periodNumbers = [...new Set(slots.map((s) => Number(s.period)).filter((p) => Number.isFinite(p) && p > 0))]
    .sort((a, b) => a - b)

  const periods = periodNumbers.map((period) => {
    const times = [...new Set(
      slots
        .filter((s) => Number(s.period) === period)
        .map((s) => normalizeTime(s.start, s.end))
        .filter(Boolean)
    )]
    return {
      period,
      time: times.length === 1 ? times[0] : (times[0] ?? ''),
    }
  })

  // 4. กริดตารางรายวัน (รวมคาบต่อเนื่องวิชา/ครู/ห้องเดียวกัน ไม่ข้ามคาบพัก 5)
  const cellMap = new Map()
  for (const lesson of lessons) {
    const slot = slotMap.get(String(lesson.timeslot_id))
    if (!slot) continue
    const key = `${slot.day}|${Number(slot.period)}`
    if (!cellMap.has(key)) cellMap.set(key, [])
    cellMap.get(key).push(lesson)
  }

  const presentDays = DAY_META.filter(([code]) => slots.some((s) => s.day === code))
  const dayRows = presentDays.map(([dayCode, dayLabel]) => {
    const blocks = []
    for (let i = 0; i < periodNumbers.length; i++) {
      const period = periodNumbers[i]
      if (period === 5) {
        blocks.push({ period, endPeriod: period, span: 1, isBreak: true, lines: ['พัก'] })
        continue
      }
      const list = cellMap.get(`${dayCode}|${period}`) ?? []
      if (!list.length) {
        blocks.push({ period, endPeriod: period, span: 1, isBreak: false, lines: [] })
        continue
      }
      const first = list[0]
      let end = i
      if (list.length === 1) {
        while (
          end + 1 < periodNumbers.length &&
          periodNumbers[end + 1] === periodNumbers[end] + 1 &&
          periodNumbers[end + 1] !== 5
        ) {
          const nextList = cellMap.get(`${dayCode}|${periodNumbers[end + 1]}`) ?? []
          if (nextList.length !== 1) break
          const next = nextList[0]
          const same =
            next.subject_id === first.subject_id &&
            next.teacher_id === first.teacher_id &&
            next.room_id === first.room_id &&
            next.group_id === first.group_id
          if (!same) break
          end++
        }
      }

      const formatLessonLines = (lesson) => {
        const tName = teacherMap.get(String(lesson.teacher_id))?.teacher_name || lesson.teacher_id || '—'
        const rTag = lesson.room_id ? `[${lesson.room_id}]` : ''
        if (mode === 'group') {
          return [lesson.subject_id, tName, rTag].filter(Boolean)
        }
        if (mode === 'teacher') {
          return [lesson.subject_id, lesson.group_id, rTag].filter(Boolean)
        }
        return [lesson.subject_id, lesson.group_id, tName].filter(Boolean)
      }

      const lines = list.length === 1
        ? formatLessonLines(first)
        : list.flatMap((item, idx) => (idx ? ['—', ...formatLessonLines(item)] : formatLessonLines(item)))

      blocks.push({
        period,
        endPeriod: periodNumbers[end],
        span: end - i + 1,
        isBreak: false,
        lines,
      })
      i = end
    }
    return { day: dayCode, label: dayLabel, blocks }
  })

  return {
    id: entityId,
    mode,
    title,
    metaRows,
    subjects,
    summaryRows,
    summaryRowCount,
    totals,
    periods,
    dayRows,
    totalLessons: lessons.length,
  }
}
