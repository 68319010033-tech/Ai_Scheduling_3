import { TYPES, TYPE_KEYS } from './schema'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
const isInt = (v) => /^\d+$/.test(String(v ?? '').trim())
const filled = (v) => String(v ?? '').trim() !== ''
const toMin = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim()); return m ? +m[1] * 60 + +m[2] : null }

// คืน rows เฉพาะเมื่อไฟล์มีคอลัมน์ครบ
function usable(tables, type) {
  const t = tables[type]
  return t && TYPES[type].columns.every((c) => t.columns.includes(c)) ? t.rows : null
}

export function validateAll(tables) {
  const issues = []
  const add = (severity, type, row, column, message, fix, reference) =>
    issues.push({ severity, type, file: TYPES[type].file, row, column, message, fix, reference })
  const rows = {}

  // 1) โครงสร้างไฟล์และช่องว่าง
  for (const type of TYPE_KEYS) {
    const t = tables[type]
    if (!t) { add('error', type, null, null, `ยังไม่มีไฟล์ ${TYPES[type].file}`, 'นำเข้าไฟล์นี้ในหน้านำเข้าข้อมูล'); continue }
    const missing = TYPES[type].columns.filter((c) => !t.columns.includes(c))
    if (missing.length) { add('error', type, null, missing[0], `ขาดคอลัมน์ ${missing.join(', ')}`, 'ตรวจหัวตารางให้ตรงกับแม่แบบ'); continue }
    rows[type] = t.rows
    t.rows.forEach((r, i) => TYPES[type].columns.forEach((c) => {
      if (!filled(r[c])) add('error', type, i, c, `ช่อง ${c} ว่าง`, 'กรอกค่าให้ครบ หรือลบแถวที่ไม่ใช้')
    }))
  }

  // 2) รหัสหลักซ้ำ
  const keys = { teacher: 'teacher_id', room: 'room_id', student_group: 'group_id', subject: 'subject_id', timeslot: 'timeslot_id' }
  const ids = {}
  for (const [type, key] of Object.entries(keys)) {
    if (!rows[type]) continue
    ids[type] = new Set()
    rows[type].forEach((r, i) => {
      const v = r[key]
      if (!filled(v)) return
      if (ids[type].has(v)) add('error', type, i, key, `รหัส ${v} ซ้ำ`, 'รหัสต้องไม่ซ้ำกัน ตรวจว่าเป็นข้อมูลซ้ำหรือพิมพ์รหัสผิด')
      ids[type].add(v)
    })
  }
  // คู่ซ้ำ
  const pairDup = (type, a, b, severity, hint) => {
    if (!rows[type]) return
    const seen = new Set()
    rows[type].forEach((r, i) => {
      const k = JSON.stringify([r[a], r[b]])
      if (seen.has(k)) {
        issues.push({ severity, type, file: TYPES[type].file, row: i, column: b,
          message: `คู่ ${r[a]} – ${r[b]} ซ้ำ`, fix: hint, duplicatePair: true })
      }
      seen.add(k)
    })
  }
  pairDup('register', 'group_id', 'subject_id', 'error', 'ลบแถวที่ซ้ำ เพราะจะทำให้นับจำนวนคาบเกิน')
  pairDup('teach', 'teacher_id', 'subject_id', 'warning', 'ลบแถวที่ซ้ำ (ไม่กระทบผลแต่ควรทำความสะอาด)')

  // 3) การอ้างอิงรหัส (H8)
  const ref = (type, col, target, label) => {
    if (!rows[type] || !ids[target]) return
    rows[type].forEach((r, i) => {
      if (filled(r[col]) && !ids[target].has(r[col]))
        add('error', type, i, col, `${col} = ${r[col]} ไม่มีใน ${TYPES[target].file}`, `แก้เป็นรหัส${label}ที่มีอยู่จริง หรือเพิ่มรหัสนี้ในไฟล์ต้นทาง (ห้ามเดารหัส)`, { target, key: keys[target] })
    })
  }
  ref('teach', 'teacher_id', 'teacher', 'ครู')
  ref('teach', 'subject_id', 'subject', 'วิชา')
  ref('register', 'group_id', 'student_group', 'กลุ่มเรียน')
  ref('register', 'subject_id', 'subject', 'วิชา')
  ref('student_group', 'advisor', 'teacher', 'ครู')

  // 4) ชนิดข้อมูล
  rows.teacher?.forEach((r, i) => {
    if (filled(r.role) && !['Leader', 'Teacher'].includes(r.role)) add('error', 'teacher', i, 'role', `role "${r.role}" ไม่ถูกต้อง`, 'ใช้ Leader หรือ Teacher เท่านั้น')
  })
  rows.room?.forEach((r, i) => {
    if (filled(r.room_type) && !['Theory', 'Lab'].includes(r.room_type)) add('error', 'room', i, 'room_type', `room_type "${r.room_type}" ไม่ถูกต้อง`, 'ใช้ Theory หรือ Lab เท่านั้น')
    if (filled(r.capacity) && (!isInt(r.capacity) || +r.capacity <= 0)) add('error', 'room', i, 'capacity', `capacity "${r.capacity}" ต้องเป็นจำนวนเต็มบวก`, 'แก้เป็นตัวเลขจำนวนที่นั่ง')
  })
  rows.student_group?.forEach((r, i) => {
    if (filled(r.student_count) && (!isInt(r.student_count) || +r.student_count <= 0)) add('error', 'student_group', i, 'student_count', `student_count "${r.student_count}" ต้องเป็นจำนวนเต็มบวก`, 'แก้เป็นจำนวนนักเรียน')
  })
  rows.subject?.forEach((r, i) => {
    for (const c of ['theory', 'practice', 'credit'])
      if (filled(r[c]) && !isInt(r[c])) add('error', 'subject', i, c, `${c} "${r[c]}" ต้องเป็นจำนวนเต็มไม่ติดลบ`, 'แก้เป็นตัวเลข เช่น 2 (ระวังค่าแบบ 2.0)')
    if (isInt(r.theory) && isInt(r.practice) && +r.theory + +r.practice === 0) add('warning', 'subject', i, 'theory', 'วิชานี้มี 0 คาบต่อสัปดาห์', 'ตรวจข้อมูล')
    if (isInt(r.theory) && isInt(r.practice) && +r.practice > 0 && +r.theory + +r.practice > 5)
      add('warning', 'subject', i, 'practice', `บล็อก ${+r.theory + +r.practice} คาบ ยาวเกินกว่าจะติดกันโดยไม่ข้ามคาบพัก (เงื่อนไข E ทำได้ไม่เกิน 5 คาบ)`, 'ถ้าเงื่อนไข E ถูกจับสลาก ข้อมูลนี้จัดไม่ได้ ให้แจ้งกรรมการ')
  })
  rows.timeslot?.forEach((r, i) => {
    if (filled(r.day) && !DAYS.includes(r.day)) add('error', 'timeslot', i, 'day', `day "${r.day}" ไม่ถูกต้อง`, 'ใช้ Mon, Tue, Wed, Thu หรือ Fri')
    if (filled(r.period) && (!isInt(r.period) || +r.period < 1 || +r.period > 10)) add('error', 'timeslot', i, 'period', `period "${r.period}" ต้องอยู่ระหว่าง 1–10`, 'แก้เป็นเลขคาบ 1–10')
    const s = toMin(r.start), e = toMin(r.end)
    if ((filled(r.start) && s === null) || (filled(r.end) && e === null)) add('error', 'timeslot', i, 'start', 'รูปแบบเวลาต้องเป็น HH:MM', 'เช่น 08:00')
    else if (s !== null && e !== null && s >= e) add('error', 'timeslot', i, 'end', 'เวลาเริ่มต้องน้อยกว่าเวลาสิ้นสุด', 'ตรวจเวลา start/end')
  })

  // 5) ตรวจความเป็นไปได้ก่อนจัดตาราง (H6, H7, จำนวนคาบ)
  const subj = new Map((rows.subject ?? []).map((s) => [s.subject_id, s]))
  if (rows.register && rows.teach && ids.subject) {
    const eligible = new Map()
    rows.teach.forEach((r) => {
      if (!ids.teacher?.has(r.teacher_id)) return
      if (!eligible.has(r.subject_id)) eligible.set(r.subject_id, new Set())
      eligible.get(r.subject_id).add(r.teacher_id)
    })
    const done = new Set()
    rows.register.forEach((r, i) => {
      if (ids.subject.has(r.subject_id) && !eligible.get(r.subject_id)?.size && !done.has(r.subject_id)) {
        add('error', 'register', i, 'subject_id', `วิชา ${r.subject_id} ไม่มีครูที่มีสิทธิ์สอนใน teach.csv (H6)`, 'เพิ่มครูของวิชานี้ใน teach.csv หรือแจ้งกรรมการ')
        done.add(r.subject_id)
      }
    })
  }
  if (rows.student_group && rows.room) {
    rows.student_group.forEach((g, i) => {
      if (!isInt(g.student_count)) return
      const fit = rows.room.filter((r) => isInt(r.capacity) && +r.capacity >= +g.student_count)
      if (!fit.length) add('error', 'student_group', i, 'student_count', `ไม่มีห้องที่จุ ${g.student_count} คนได้ (H7)`, 'ตรวจ student_count และ capacity ของห้อง แจ้งกรรมการหากผิดปกติ')
      else if (rows.register && subj.size) {
        const needLab = rows.register.some((r) => r.group_id === g.group_id && isInt(subj.get(r.subject_id)?.practice) && +subj.get(r.subject_id).practice > 0)
        if (needLab && !fit.some((r) => r.room_type === 'Lab'))
          add('warning', 'student_group', i, 'student_count', `ไม่มีห้อง Lab ที่จุ ${g.student_count} คนได้ (เงื่อนไข A)`, 'ถ้าเงื่อนไข A ถูกจับสลาก กลุ่มนี้จัดวิชาปฏิบัติไม่ได้ ให้แจ้งกรรมการ')
      }
    })
  }
  if (rows.register && rows.timeslot && subj.size) {
    const avail = rows.timeslot.filter((t) => t.period !== '5').length
    const load = new Map()
    rows.register.forEach((r) => {
      const s = subj.get(r.subject_id)
      if (s && isInt(s.theory) && isInt(s.practice)) load.set(r.group_id, (load.get(r.group_id) ?? 0) + +s.theory + +s.practice)
    })
    const done = new Set()
    rows.register.forEach((r, i) => {
      if (!done.has(r.group_id) && (load.get(r.group_id) ?? 0) > avail) {
        add('error', 'register', i, 'group_id', `กลุ่ม ${r.group_id} มี ${load.get(r.group_id)} คาบ แต่มีคาบว่างให้จัดเพียง ${avail} (ไม่นับคาบ 5)`, 'ตรวจ register.csv และ timeslot.csv')
        done.add(r.group_id)
      }
    })
  }
  return issues
}

export function summarize(tables) {
  const counts = Object.fromEntries(TYPE_KEYS.map((k) => [k, tables[k]?.rows.length ?? 0]))
  const subj = new Map((usable(tables, 'subject') ?? []).map((s) => [s.subject_id, s]))
  let periods = 0
  for (const r of usable(tables, 'register') ?? []) {
    const s = subj.get(r.subject_id)
    if (s && isInt(s.theory) && isInt(s.practice)) periods += +s.theory + +s.practice
  }
  return { counts, registrations: counts.register, periods, filesReady: TYPE_KEYS.filter((k) => tables[k]).length }
}
