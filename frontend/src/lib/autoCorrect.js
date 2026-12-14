// ระบบแนะนำการแก้ไขอัตโนมัติแบบปลอดภัย (ไม่เดารหัสหรือสร้างข้อมูลเท็จ)

const ROLE_ALIASES = {
  leader: 'Leader',
  lead: 'Leader',
  หัวหน้า: 'Leader',
  หัวหน้าแผนก: 'Leader',
  'หน.': 'Leader',
  teacher: 'Teacher',
  staff: 'Teacher',
  instructor: 'Teacher',
  ครู: 'Teacher',
  ครูผู้สอน: 'Teacher',
  อาจารย์: 'Teacher',
  ผู้สอน: 'Teacher',
}

const ROOM_TYPE_ALIASES = {
  theory: 'Theory',
  lecture: 'Theory',
  classroom: 'Theory',
  ทฤษฎี: 'Theory',
  ห้องทฤษฎี: 'Theory',
  บรรยาย: 'Theory',
  lab: 'Lab',
  laboratory: 'Lab',
  workshop: 'Lab',
  computer: 'Lab',
  ปฏิบัติ: 'Lab',
  ปฏิบัติการ: 'Lab',
  ห้องปฏิบัติการ: 'Lab',
  แล็บ: 'Lab',
  แลป: 'Lab',
}

const DAY_ALIASES = {
  mon: 'Mon',
  monday: 'Mon',
  'mon.': 'Mon',
  จันทร์: 'Mon',
  วันจันทร์: 'Mon',
  'จ.': 'Mon',
  tue: 'Tue',
  tues: 'Tue',
  tuesday: 'Tue',
  'tue.': 'Tue',
  อังคาร: 'Tue',
  วันอังคาร: 'Tue',
  'อ.': 'Tue',
  wed: 'Wed',
  weds: 'Wed',
  wednesday: 'Wed',
  'wed.': 'Wed',
  พุธ: 'Wed',
  วันพุธ: 'Wed',
  'พ.': 'Wed',
  thu: 'Thu',
  thur: 'Thu',
  thurs: 'Thu',
  thursday: 'Thu',
  'thu.': 'Thu',
  พฤหัส: 'Thu',
  พฤหัสบดี: 'Thu',
  วันพฤหัสบดี: 'Thu',
  'พฤ.': 'Thu',
  fri: 'Fri',
  friday: 'Fri',
  'fri.': 'Fri',
  ศุกร์: 'Fri',
  วันศุกร์: 'Fri',
  'ศ.': 'Fri',
}

const WORD_NUMBERS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ศูนย์: 0, หนึ่ง: 1, สอง: 2, สาม: 3, สี่: 4, ห้า: 5,
  หก: 6, เจ็ด: 7, แปด: 8, เก้า: 9, สิบ: 10,
}

const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙'

function toArabicDigits(str) {
  return String(str ?? '').replace(/[๐-๙]/g, (ch) => String(THAI_DIGITS.indexOf(ch)))
}

function normalizeIdToken(str) {
  return String(str ?? '')
    .trim()
    .replace(/[\s\u200B\uFEFF]+/g, '')
    .replace(/[–—−]/g, '-')
    .toLowerCase()
}

function parseSafeInteger(raw, column) {
  const cleaned = toArabicDigits(raw).trim().toLowerCase()
  if (!cleaned) return null

  let num = null
  if (Object.hasOwn(WORD_NUMBERS, cleaned)) {
    num = WORD_NUMBERS[cleaned]
  } else if (/^\d+\.0+$/.test(cleaned)) {
    num = Number(cleaned.split('.')[0])
  } else if (/^(?:คาบ|period)?\s*(\d{1,4})(?:\.0+)?\s*(?:คน|ที่นั่ง|ชม\.?|ชั่วโมง|คาบ|หน่วยกิต|students?|seats?)?$/i.test(cleaned)) {
    const m = cleaned.match(/(\d{1,4})/)
    if (m) num = Number(m[1])
  } else if (/^\d{1,3}(?:,\d{3})+$/.test(cleaned)) {
    num = Number(cleaned.replace(/,/g, ''))
  }

  if (num === null || !Number.isInteger(num) || num < 0) return null
  if (['capacity', 'student_count', 'period'].includes(column) && num < 1) return null
  if (column === 'period' && num > 10) return null
  const out = String(num)
  return out !== String(raw).trim() ? out : null
}

function parseSafeTime(raw) {
  const cleaned = toArabicDigits(raw).trim().replace(/\s*น\.?$/i, '')
  const m = /^(\d{1,2})[.:](\d{2})(?::00)?$/.exec(cleaned)
  if (!m) return null
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null
  const formatted = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
  return formatted !== String(raw).trim() ? formatted : null
}

export function suggestCorrection(issue, tables, history) {
  const { type, row, column, reference } = issue
  if (row == null) return null

  // 0. แถวว่างเปล่าทั้งแถว (เช่น แถวว่างท้ายไฟล์ CSV จาก Excel) -> ลบแถวได้ปลอดภัย
  if (issue.blankRow) {
    return { duplicateOf: -1, removeBlank: true }
  }

  // 1. ข้อเสนอแก้รหัสหลักที่พิมพ์ผิดรูปแบบ (เช่น 30000_1201 -> 30000-1201 หรือ nt22 -> NT22)
  if (issue.suggestedValue) {
    return { value: issue.suggestedValue }
  }

  const value = tables[type]?.rows[row]?.[column]
  if (value == null || !String(value).trim()) return null

  // 2. แถวซ้ำเหมือนกันทุกคอลัมน์ -> ลบแถวซ้ำได้ปลอดภัย
  if (issue.duplicatePair) {
    const entries = tables[type].rows
    const current = entries[row]
    const first = entries.findIndex((entry, index) => index < row &&
      Object.keys(entry).length === Object.keys(current).length &&
      Object.keys(current).every((key) => Object.hasOwn(entry, key) && String(entry[key] ?? '').trim() === String(current[key] ?? '').trim()))
    return first >= 0 ? { duplicateOf: first } : null
  }

  const normalized = String(value).trim().toLowerCase()

  // 3. รหัสอ้างอิงผิดตัวพิมพ์เล็ก-ใหญ่ / เว้นวรรค / ขีดกลาง -> จับคู่กับรหัสที่มีอยู่จริงเท่านั้น
  if (reference) {
    const { target, key } = reference
    const targetToken = normalizeIdToken(value)
    const matches = (tables[target]?.rows ?? []).filter((entry) => normalizeIdToken(entry[key]) === targetToken)
    if (matches.length === 1 && matches[0][key] !== value) {
      const candidate = String(matches[0][key])
      // อย่าแก้รหัสตัวพิมพ์ใหญ่ในตารางลูกให้กลายเป็นตัวพิมพ์เล็ก (ให้ไปแก้รหัสต้นทางที่เป็นตัวเล็กแทน)
      if (String(value) === String(value).toUpperCase() && candidate !== candidate.toUpperCase()) return null
      return { value: candidate }
    }
    if (!matches.length) {
      const deleted = (history ?? []).findLast((action) => action.kind === 'remove' && action.type === target && action.row[key] === value)
      if (deleted) return { target, restored: deleted.row, id: value }
    }
    return null
  }

  // 4. คำมาตรฐานของ role / room_type / day (รองรับทั้งอังกฤษและคำไทย)
  if (column === 'role' && ROLE_ALIASES[normalized] && ROLE_ALIASES[normalized] !== value) {
    return { value: ROLE_ALIASES[normalized] }
  }
  if (column === 'room_type' && ROOM_TYPE_ALIASES[normalized] && ROOM_TYPE_ALIASES[normalized] !== value) {
    return { value: ROOM_TYPE_ALIASES[normalized] }
  }
  if (column === 'day' && DAY_ALIASES[normalized] && DAY_ALIASES[normalized] !== value) {
    return { value: DAY_ALIASES[normalized] }
  }

  // 5. ตัวเลขที่มี .0 / หน่วยต่อท้าย ("31 คน") / เลขไทย / คำอ่านอังกฤษ ("one")
  if (['capacity', 'student_count', 'theory', 'practice', 'credit', 'period'].includes(column)) {
    const fixedInt = parseSafeInteger(value, column)
    if (fixedInt !== null) return { value: fixedInt }
  }

  // 6. เวลาใน timeslot.csv เช่น 10.00 / 08:00:00 / 08.00 น. -> 10:00 / 08:00
  if (type === 'timeslot' && ['start', 'end'].includes(column)) {
    const fixedTime = parseSafeTime(value)
    if (fixedTime !== null) return { value: fixedTime }
  }

  return null
}
