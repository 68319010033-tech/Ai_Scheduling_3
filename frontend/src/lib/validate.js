import { TYPES, TYPE_KEYS } from './schema.js'
import { tr } from './preferences.js'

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
  const add = (severity, type, row, column, message, fix, reference, extra = null) =>
    issues.push({ severity, type, file: TYPES[type].file, row, column, message, fix, reference, ...(extra ?? {}) })
  const rows = {}

  // 1) โครงสร้างไฟล์และช่องว่าง
  for (const type of TYPE_KEYS) {
    const t = tables[type]
    if (!t) {
      add('error', type, null, null,
        tr(`ยังไม่มีไฟล์ ${TYPES[type].file}`, `Missing file ${TYPES[type].file}`),
        tr('นำเข้าไฟล์นี้ในหน้านำเข้าข้อมูล', 'Upload this file on the Upload page'))
      continue
    }
    const missing = TYPES[type].columns.filter((c) => !t.columns.includes(c))
    if (missing.length) {
      add('error', type, null, missing[0],
        tr(`ขาดคอลัมน์ ${missing.join(', ')}`, `Missing column(s): ${missing.join(', ')}`),
        tr('ตรวจหัวตารางให้ตรงกับแม่แบบ', 'Check headers against the CSV template'))
      continue
    }
    rows[type] = t.rows
    t.rows.forEach((r, i) => {
      const cols = TYPES[type].columns
      if (cols.every((c) => !filled(r[c]))) {
        add('error', type, i, cols[0],
          tr('แถวว่างเปล่าทั้งแถว', 'Entire row is blank'),
          tr('ลบแถวว่างที่ไม่ใช้ออก', 'Remove the empty row'),
          undefined,
          { blankRow: true })
        return
      }
      cols.forEach((c) => {
        if (!filled(r[c])) {
          add('error', type, i, c,
            tr(`ช่อง ${c} ว่าง`, `Field ${c} is empty`),
            tr('กรอกค่าให้ครบ หรือลบแถวที่ไม่ใช้', 'Fill in the value or delete unused rows'))
        }
      })
    })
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
      if (ids[type].has(v)) {
        add('error', type, i, key,
          tr(`รหัส ${v} ซ้ำ`, `Duplicate ID ${v}`),
          tr('รหัสต้องไม่ซ้ำกัน ตรวจว่าเป็นข้อมูลซ้ำหรือพิมพ์รหัสผิด', 'IDs must be unique. Check for duplicate rows or typos.'),
          undefined,
          { duplicatePair: true })
      }
      ids[type].add(v)
    })
  }
  // คู่ซ้ำ
  const pairDup = (type, a, b, severity, hint) => {
    if (!rows[type]) return
    const seen = new Set()
    rows[type].forEach((r, i) => {
      const k = `${r[a]}|${r[b]}`
      if (seen.has(k)) {
        add(severity, type, i, b, tr(`คู่ ${r[a]} – ${r[b]} ซ้ำ`, `Duplicate pair ${r[a]} – ${r[b]}`), hint, undefined, { duplicatePair: true })
      }
      seen.add(k)
    })
  }
  pairDup('register', 'group_id', 'subject_id', 'error',
    tr('ลบแถวที่ซ้ำ เพราะจะทำให้นับจำนวนคาบเกิน', 'Delete the duplicate row so periods are not double-counted'))
  pairDup('teach', 'teacher_id', 'subject_id', 'warning',
    tr('ลบแถวที่ซ้ำ (ไม่กระทบผลแต่ควรทำความสะอาด)', 'Remove the duplicate row to keep data clean'))

  // 3) การอ้างอิงรหัส (H8)
  const ref = (type, col, target, labelTh, labelEn) => {
    if (!rows[type] || !ids[target]) return
    rows[type].forEach((r, i) => {
      if (filled(r[col]) && !ids[target].has(r[col])) {
        add('error', type, i, col,
          tr(`${col} = ${r[col]} ไม่มีใน ${TYPES[target].file}`, `${col} = ${r[col]} does not exist in ${TYPES[target].file}`),
          tr(`แก้เป็นรหัส${labelTh}ที่มีอยู่จริง หรือเพิ่มรหัสนี้ในไฟล์ต้นทาง (ห้ามเดารหัส)`, `Use an existing ${labelEn} ID or add it to the source table (do not guess IDs)`),
          { target, key: keys[target] })
      }
    })
  }
  ref('teach', 'teacher_id', 'teacher', 'ครู', 'teacher')
  ref('teach', 'subject_id', 'subject', 'วิชา', 'subject')
  ref('register', 'group_id', 'student_group', 'กลุ่มเรียน', 'group')
  ref('register', 'subject_id', 'subject', 'วิชา', 'subject')
  ref('student_group', 'advisor', 'teacher', 'ครู', 'teacher')

  // 3.5) ตรวจรหัสหลักใน subject.csv ที่พิมพ์ _ แทน - (เช่น 30000_1201 ขณะที่ตารางอื่นใช้ 30000-1201)
  if (rows.subject && (rows.register || rows.teach)) {
    const usedSubjectIds = new Set([
      ...(rows.register ?? []).map((r) => String(r.subject_id ?? '').trim()),
      ...(rows.teach ?? []).map((r) => String(r.subject_id ?? '').trim()),
    ].filter(Boolean))
    rows.subject.forEach((r, i) => {
      const sid = String(r.subject_id ?? '').trim()
      if (!sid || usedSubjectIds.has(sid)) return
      const hyphenated = sid.replace(/[_–—]+/g, '-')
      if (hyphenated !== sid && usedSubjectIds.has(hyphenated) && !ids.subject?.has(hyphenated)) {
        add('error', 'subject', i, 'subject_id',
          tr(`รหัสวิชา "${sid}" ใช้เครื่องหมายผิดรูปแบบ (ไฟล์ลงทะเบียนใช้ "${hyphenated}")`, `Subject ID "${sid}" uses a different separator (other files use "${hyphenated}")`),
          tr(`แก้เป็น "${hyphenated}" เพื่อให้ตรงกับ teach.csv และ register.csv`, `Change to "${hyphenated}" to match teach.csv and register.csv`),
          undefined,
          { suggestedValue: hyphenated })
      }
    })
  }

  // 3.6) ตรวจรหัสครูหลักพิมพ์ตัวเล็ก (เช่น nt22 ขณะที่ตารางอื่นใช้ NT22)
  if (rows.teacher && (rows.teach || rows.student_group)) {
    const usedTeacherIds = new Set([
      ...(rows.teach ?? []).map((r) => String(r.teacher_id ?? '').trim()),
      ...(rows.student_group ?? []).map((r) => String(r.advisor ?? '').trim()),
    ].filter(Boolean))
    rows.teacher.forEach((r, i) => {
      const tid = String(r.teacher_id ?? '').trim()
      if (!tid || usedTeacherIds.has(tid)) return
      const upper = tid.toUpperCase()
      if (upper !== tid && usedTeacherIds.has(upper) && !ids.teacher?.has(upper)) {
        add('error', 'teacher', i, 'teacher_id',
          tr(`รหัสครู "${tid}" พิมพ์ตัวพิมพ์เล็กไม่ตรงกับไฟล์อื่น ("${upper}")`, `Teacher ID "${tid}" casing does not match other files ("${upper}")`),
          tr(`แก้เป็น "${upper}" เพื่อให้ตรงกับ teach.csv และ student_group.csv`, `Change to "${upper}" to match teach.csv and student_group.csv`),
          undefined,
          { suggestedValue: upper })
      }
    })
  }

  // 4) ชนิดข้อมูล
  rows.teacher?.forEach((r, i) => {
    if (filled(r.role) && !['Leader', 'Teacher'].includes(r.role)) {
      add('error', 'teacher', i, 'role',
        tr(`role "${r.role}" ไม่ถูกต้อง`, `Invalid role "${r.role}"`),
        tr('ใช้ Leader หรือ Teacher เท่านั้น', 'Use Leader or Teacher only'))
    }
  })
  rows.room?.forEach((r, i) => {
    if (filled(r.room_type) && !['Theory', 'Lab'].includes(r.room_type)) {
      add('error', 'room', i, 'room_type',
        tr(`room_type "${r.room_type}" ไม่ถูกต้อง`, `Invalid room_type "${r.room_type}"`),
        tr('ใช้ Theory หรือ Lab เท่านั้น', 'Use Theory or Lab only'))
    }
    if (filled(r.capacity) && (!isInt(r.capacity) || +r.capacity <= 0)) {
      add('error', 'room', i, 'capacity',
        tr(`capacity "${r.capacity}" ต้องเป็นจำนวนเต็มบวก`, `capacity "${r.capacity}" must be a positive integer`),
        tr('แก้เป็นตัวเลขจำนวนที่นั่ง', 'Enter a positive seat count'))
    }
  })
  rows.student_group?.forEach((r, i) => {
    if (filled(r.student_count) && (!isInt(r.student_count) || +r.student_count <= 0)) {
      add('error', 'student_group', i, 'student_count',
        tr(`student_count "${r.student_count}" ต้องเป็นจำนวนเต็มบวก`, `student_count "${r.student_count}" must be a positive integer`),
        tr('แก้เป็นจำนวนนักเรียน', 'Enter a positive student count'))
    }
  })
  rows.subject?.forEach((r, i) => {
    for (const c of ['theory', 'practice', 'credit']) {
      if (filled(r[c]) && !isInt(r[c])) {
        add('error', 'subject', i, c,
          tr(`${c} "${r[c]}" ต้องเป็นจำนวนเต็มไม่ติดลบ`, `${c} "${r[c]}" must be a non-negative integer`),
          tr('แก้เป็นตัวเลข เช่น 2 (ระวังค่าแบบ 2.0)', 'Use a whole number such as 2 (avoid decimals like 2.0)'))
      }
    }
    if (isInt(r.theory) && isInt(r.practice) && +r.theory + +r.practice === 0) {
      add('warning', 'subject', i, 'theory',
        tr('วิชานี้มี 0 คาบต่อสัปดาห์', 'This subject has 0 periods/week'),
        tr('ตรวจข้อมูล', 'Verify subject workload'))
    }
    if (isInt(r.theory) && isInt(r.practice) && +r.practice > 0 && +r.theory + +r.practice > 5) {
      add('warning', 'subject', i, 'practice',
        tr(`บล็อก ${+r.theory + +r.practice} คาบ ยาวเกินกว่าจะติดกันโดยไม่ข้ามคาบพัก (เงื่อนไข E ทำได้ไม่เกิน 5 คาบ)`, `A ${+r.theory + +r.practice}-period block cannot fit contiguously without crossing lunch (Rule E max is 5)`),
        tr('ถ้าเงื่อนไข E ถูกจับสลาก ข้อมูลนี้จัดไม่ได้ ให้แจ้งกรรมการ', 'If Rule E is enabled, this dataset is infeasible — report to judges'))
    }
  })
  rows.timeslot?.forEach((r, i) => {
    if (filled(r.day) && !DAYS.includes(r.day)) {
      add('error', 'timeslot', i, 'day',
        tr(`day "${r.day}" ไม่ถูกต้อง`, `Invalid day "${r.day}"`),
        tr('ใช้ Mon, Tue, Wed, Thu หรือ Fri', 'Use Mon, Tue, Wed, Thu, or Fri'))
    }
    if (filled(r.period) && (!isInt(r.period) || +r.period < 1 || +r.period > 10)) {
      add('error', 'timeslot', i, 'period',
        tr(`period "${r.period}" ต้องอยู่ระหว่าง 1–10`, `period "${r.period}" must be between 1 and 10`),
        tr('แก้เป็นเลขคาบ 1–10', 'Use period numbers 1–10'))
    }
    const s = toMin(r.start), e = toMin(r.end)
    if (filled(r.start) && s === null) {
      add('error', 'timeslot', i, 'start',
        tr(`เวลาเริ่ม "${r.start}" ต้องเป็นรูปแบบ HH:MM`, `Start time "${r.start}" must be HH:MM`),
        tr('เช่น 08:00', 'Example: 08:00'))
    }
    if (filled(r.end) && e === null) {
      add('error', 'timeslot', i, 'end',
        tr(`เวลาสิ้นสุด "${r.end}" ต้องเป็นรูปแบบ HH:MM`, `End time "${r.end}" must be HH:MM`),
        tr('เช่น 09:00', 'Example: 09:00'))
    }
    if (s !== null && e !== null && s >= e) {
      add('error', 'timeslot', i, 'end',
        tr('เวลาเริ่มต้องน้อยกว่าเวลาสิ้นสุด', 'Start time must be earlier than end time'),
        tr('ตรวจเวลา start/end', 'Check start and end times'))
    }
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
        add('error', 'register', i, 'subject_id',
          tr(`วิชา ${r.subject_id} ไม่มีครูที่มีสิทธิ์สอนใน teach.csv (H6)`, `Subject ${r.subject_id} has no eligible teacher in teach.csv (H6)`),
          tr('เพิ่มครูของวิชานี้ใน teach.csv หรือแจ้งกรรมการ', 'Add an eligible teacher in teach.csv or notify judges'))
        done.add(r.subject_id)
      }
    })
  }
  if (rows.student_group && rows.room) {
    rows.student_group.forEach((g, i) => {
      if (!isInt(g.student_count)) return
      const fit = rows.room.filter((r) => isInt(r.capacity) && +r.capacity >= +g.student_count)
      if (!fit.length) {
        add('error', 'student_group', i, 'student_count',
          tr(`ไม่มีห้องที่จุ ${g.student_count} คนได้ (H7)`, `No room can fit ${g.student_count} students (H7)`),
          tr('ตรวจ student_count และ capacity ของห้อง แจ้งกรรมการหากผิดปกติ', 'Verify student_count and room capacity; notify judges if abnormal'))
      } else if (rows.register && subj.size) {
        const needLab = rows.register.some((r) => r.group_id === g.group_id && !['HR01', 'ACT01'].includes(r.subject_id) && isInt(subj.get(r.subject_id)?.practice) && +subj.get(r.subject_id).practice > 0)
        if (needLab && !fit.some((r) => r.room_type === 'Lab')) {
          add('warning', 'student_group', i, 'student_count',
            tr(`ไม่มีห้อง Lab ที่จุ ${g.student_count} คนได้ (เงื่อนไข A)`, `No Lab room can fit ${g.student_count} students (Rule A)`),
            tr('ถ้าเงื่อนไข A ถูกจับสลาก กลุ่มนี้จัดวิชาปฏิบัติไม่ได้ ให้แจ้งกรรมการ', 'If Rule A is enabled, practical classes for this group cannot be scheduled'))
        }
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
        add('error', 'register', i, 'group_id',
          tr(`กลุ่ม ${r.group_id} มี ${load.get(r.group_id)} คาบ แต่มีคาบว่างให้จัดเพียง ${avail} (ไม่นับคาบ 5)`, `Group ${r.group_id} requires ${load.get(r.group_id)} periods, exceeding ${avail} available teaching slots`),
          tr('ตรวจ register.csv และ timeslot.csv', 'Verify register.csv and timeslot.csv'))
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
