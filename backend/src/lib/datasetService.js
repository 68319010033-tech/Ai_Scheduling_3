import crypto from 'node:crypto'

export const TABLE_SCHEMAS = {
  teacher: {
    fileName: 'teacher.csv',
    requiredColumns: ['teacher_id', 'teacher_name', 'role'],
    primaryKey: ['teacher_id'],
    intColumns: [],
    sampleRow: { teacher_id: 'NT01', teacher_name: 'ครูผู้สอน 01', role: 'Leader' },
  },
  room: {
    fileName: 'room.csv',
    requiredColumns: ['room_id', 'room_name', 'room_type', 'capacity'],
    primaryKey: ['room_id'],
    intColumns: ['capacity'],
    sampleRow: { room_id: 'NR01', room_name: 'ห้องทฤษฎี 01', room_type: 'Theory', capacity: '30' },
  },
  student_group: {
    fileName: 'student_group.csv',
    requiredColumns: ['group_id', 'group_name', 'student_count', 'advisor'],
    primaryKey: ['group_id'],
    intColumns: ['student_count'],
    sampleRow: {
      group_id: 'NG01',
      group_name: 'ปวส.1 เทคโนโลยีสารสนเทศ กลุ่ม 1',
      student_count: '29',
      advisor: 'NT01',
    },
  },
  teach: {
    fileName: 'teach.csv',
    requiredColumns: ['teacher_id', 'subject_id'],
    primaryKey: ['teacher_id', 'subject_id'],
    intColumns: [],
    sampleRow: { teacher_id: 'NT01', subject_id: 'HR01' },
  },
  timeslot: {
    fileName: 'timeslot.csv',
    requiredColumns: ['timeslot_id', 'day', 'period', 'start', 'end'],
    primaryKey: ['timeslot_id'],
    intColumns: ['period'],
    sampleRow: { timeslot_id: '1', day: 'Mon', period: '1', start: '08:00', end: '09:00' },
  },
  register: {
    fileName: 'register.csv',
    requiredColumns: ['group_id', 'subject_id'],
    primaryKey: ['group_id', 'subject_id'],
    intColumns: [],
    sampleRow: { group_id: 'NG01', subject_id: '30000-1101' },
  },
  subject: {
    fileName: 'subject.csv',
    requiredColumns: ['subject_id', 'subject_name', 'theory', 'practice', 'credit'],
    primaryKey: ['subject_id'],
    intColumns: ['theory', 'practice', 'credit'],
    sampleRow: {
      subject_id: '30000-1101',
      subject_name: 'ภาษาไทยเพื่ออาชีพ',
      theory: '2',
      practice: '0',
      credit: '2',
    },
  },
}

export const TABLE_TYPES = Object.keys(TABLE_SCHEMAS)

const VALID_ROLES = new Map([
  ['leader', 'Leader'],
  ['teacher', 'Teacher'],
])

const VALID_ROOM_TYPES = new Map([
  ['theory', 'Theory'],
  ['lab', 'Lab'],
])

const VALID_DAYS = new Map([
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

export const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']

function cleanHeader(h) {
  return String(h ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
}

function cellToString(val) {
  if (val === null || val === undefined) return ''
  return String(val)
}

function isDecimalIntegerString(str) {
  return /^-?\d+\.0+$/.test(str.trim())
}

function parseStrictInt(str) {
  const s = String(str ?? '').trim()
  if (!/^-?\d+$/.test(s)) return null
  return Number.parseInt(s, 10)
}

function stableHash(parts) {
  return crypto
    .createHash('sha1')
    .update(parts.map((p) => String(p ?? '')).join('|'))
    .digest('hex')
    .slice(0, 12)
}

/**
 * RFC-4180 CSV parser supporting UTF-8 BOM, quoted fields, and CRLF/LF.
 */
export function parseCsvText(csvText) {
  const text = String(csvText ?? '').replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  const nonEmptyRows = rows.filter((r) => r.some((cell) => cell.trim() !== ''))
  if (nonEmptyRows.length === 0) {
    return { headers: [], rows: [] }
  }

  const headers = nonEmptyRows[0].map(cleanHeader)
  const dataRows = nonEmptyRows.slice(1).map((vals) => {
    const obj = {}
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? ''
    })
    return obj
  })

  return { headers, rows: dataRows }
}

function escapeCsvCell(val) {
  const s = String(val ?? '')
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

export function rowsToCsv(columns, rows, includeBom = true) {
  const headerLine = columns.map(escapeCsvCell).join(',')
  const dataLines = rows.map((row) => columns.map((col) => escapeCsvCell(row?.[col] ?? '')).join(','))
  const csv = [headerLine, ...dataLines].join('\r\n') + '\r\n'
  return includeBom ? `\uFEFF${csv}` : csv
}

export function cleaningLogToCsv(cleaningLog = []) {
  const columns = [
    'file',
    'row_or_id',
    'field',
    'original_value',
    'corrected_value',
    'reason',
    'committee_confirmation',
  ]
  const rows = cleaningLog.map((entry) => ({
    file: entry.file || '',
    row_or_id: entry.rowOrId || entry.row_or_id || '',
    field: entry.field || '',
    original_value: entry.originalValue ?? entry.original_value ?? '',
    corrected_value: entry.correctedValue ?? entry.corrected_value ?? '',
    reason: entry.reason || '',
    committee_confirmation: entry.committeeConfirmation || entry.committee_confirmation || '',
  }))
  return rowsToCsv(columns, rows, true)
}

export function buildSampleTimeslotRows() {
  const periods = [
    [1, '08:00', '09:00'],
    [2, '09:00', '10:00'],
    [3, '10:00', '11:00'],
    [4, '11:00', '12:00'],
    [5, '12:00', '13:00'],
    [6, '13:00', '14:00'],
    [7, '14:00', '15:00'],
    [8, '15:00', '16:00'],
    [9, '16:00', '17:00'],
    [10, '17:00', '18:00'],
  ]
  const rows = []
  let id = 1
  for (const day of DAY_ORDER) {
    for (const [period, start, end] of periods) {
      rows.push({
        timeslot_id: String(id++),
        day,
        period: String(period),
        start,
        end,
      })
    }
  }
  return rows
}

const TABLE_GUIDES = {
  teacher: {
    titleTh: 'ครูผู้สอน',
    titleEn: 'Teachers',
    descriptionTh: 'รายชื่อครูผู้สอนทั้งหมดและตำแหน่ง (Leader / Teacher) สำหรับตรวจเงื่อนไขประชุมหัวหน้าและสิทธิ์การสอน',
    descriptionEn: 'All instructors and their roles (Leader / Teacher) used for leader meetings and eligibility.',
    columnGuides: [
      { name: 'teacher_id', required: true, type: 'string', example: 'NT01', descriptionTh: 'รหัสครูผู้สอน (ห้ามซ้ำ)', descriptionEn: 'Unique teacher ID' },
      { name: 'teacher_name', required: true, type: 'string', example: 'ครูสมชาย ใจดี', descriptionTh: 'ชื่อ-สกุลครูผู้สอน', descriptionEn: 'Teacher full name' },
      { name: 'role', required: true, type: 'enum(Leader|Teacher)', example: 'Leader', descriptionTh: 'ตำแหน่ง: Leader หรือ Teacher', descriptionEn: 'Role: Leader or Teacher' },
    ],
    sampleRows: [
      { teacher_id: 'NT01', teacher_name: 'ครูสมชาย ใจดี', role: 'Leader' },
      { teacher_id: 'NT02', teacher_name: 'ครูสมหญิง พัฒนา', role: 'Teacher' },
      { teacher_id: 'NT03', teacher_name: 'ครูวิทยา เทคโนโลยี', role: 'Teacher' },
      { teacher_id: 'NT04', teacher_name: 'ครูอารีย์ กิจกรรม', role: 'Teacher' },
    ],
  },
  room: {
    fileName: 'room.csv',
    titleTh: 'ห้องเรียน',
    titleEn: 'Rooms',
    descriptionTh: 'รายการห้องเรียน ประเภทห้อง (Theory / Lab) และจำนวนที่นั่งรองรับผู้เรียน',
    descriptionEn: 'Available rooms, room type (Theory / Lab), and student seating capacity.',
    columnGuides: [
      { name: 'room_id', required: true, type: 'string', example: 'NR01', descriptionTh: 'รหัสห้องเรียน (ห้ามซ้ำ)', descriptionEn: 'Unique room ID' },
      { name: 'room_name', required: true, type: 'string', example: 'ห้องทฤษฎี 101', descriptionTh: 'ชื่อห้องเรียน', descriptionEn: 'Room display name' },
      { name: 'room_type', required: true, type: 'enum(Theory|Lab)', example: 'Theory', descriptionTh: 'ประเภทห้อง: Theory หรือ Lab', descriptionEn: 'Room type: Theory or Lab' },
      { name: 'capacity', required: true, type: 'integer', example: '35', descriptionTh: 'ความจุห้อง (จำนวนที่นั่ง > 0)', descriptionEn: 'Seating capacity (> 0)' },
    ],
    sampleRows: [
      { room_id: 'NR01', room_name: 'ห้องทฤษฎี 101', room_type: 'Theory', capacity: '35' },
      { room_id: 'NR02', room_name: 'ห้องทฤษฎี 102', room_type: 'Theory', capacity: '35' },
      { room_id: 'NR03', room_name: 'ห้องปฏิบัติการคอมพิวเตอร์ 1', room_type: 'Lab', capacity: '35' },
      { room_id: 'NR04', room_name: 'ห้องปฏิบัติการคอมพิวเตอร์ 2', room_type: 'Lab', capacity: '35' },
    ],
  },
  student_group: {
    titleTh: 'กลุ่มเรียน',
    titleEn: 'Student Groups',
    descriptionTh: 'ข้อมูลกลุ่มนักเรียน จำนวนผู้เรียน และรหัสครูที่ปรึกษา (advisor) ของแต่ละกลุ่ม',
    descriptionEn: 'Student groups, student counts, and assigned advisor teacher_id.',
    columnGuides: [
      { name: 'group_id', required: true, type: 'string', example: 'NG01', descriptionTh: 'รหัสกลุ่มเรียน (ห้ามซ้ำ)', descriptionEn: 'Unique group ID' },
      { name: 'group_name', required: true, type: 'string', example: 'ปวส.1 เทคโนโลยีสารสนเทศ กลุ่ม 1', descriptionTh: 'ชื่อกลุ่มเรียน', descriptionEn: 'Group name' },
      { name: 'student_count', required: true, type: 'integer', example: '28', descriptionTh: 'จำนวนผู้เรียนในกลุ่ม (> 0)', descriptionEn: 'Number of students (> 0)' },
      { name: 'advisor', required: true, type: 'teacher_id', example: 'NT01', descriptionTh: 'รหัสครูที่ปรึกษา (ต้องตรงกับ teacher_id ใน teacher.csv)', descriptionEn: 'Advisor teacher_id (must exist in teacher.csv)' },
    ],
    sampleRows: [
      { group_id: 'NG01', group_name: 'ปวส.1 เทคโนโลยีสารสนเทศ กลุ่ม 1', student_count: '28', advisor: 'NT01' },
      { group_id: 'NG02', group_name: 'ปวส.1 เทคโนโลยีสารสนเทศ กลุ่ม 2', student_count: '26', advisor: 'NT02' },
    ],
  },
  subject: {
    titleTh: 'รายวิชา',
    titleEn: 'Subjects',
    descriptionTh: 'รายวิชาทั้งหมดพร้อมจำนวนคาบทฤษฎี (theory) ปฏิบัติ (practice) และหน่วยกิต (credit)',
    descriptionEn: 'All subjects with weekly theory periods, practice periods, and credits.',
    columnGuides: [
      { name: 'subject_id', required: true, type: 'string', example: '30000-1101', descriptionTh: 'รหัสวิชา (ห้ามซ้ำ)', descriptionEn: 'Unique subject ID' },
      { name: 'subject_name', required: true, type: 'string', example: 'ภาษาไทยเพื่ออาชีพ', descriptionTh: 'ชื่อรายวิชา', descriptionEn: 'Subject name' },
      { name: 'theory', required: true, type: 'integer', example: '2', descriptionTh: 'จำนวนคาบทฤษฎีต่อสัปดาห์ (>= 0)', descriptionEn: 'Theory periods/week (>= 0)' },
      { name: 'practice', required: true, type: 'integer', example: '0', descriptionTh: 'จำนวนคาบปฏิบัติต่อสัปดาห์ (>= 0)', descriptionEn: 'Practice periods/week (>= 0)' },
      { name: 'credit', required: true, type: 'integer', example: '2', descriptionTh: 'หน่วยกิต (>= 0)', descriptionEn: 'Credits (>= 0)' },
    ],
    sampleRows: [
      { subject_id: 'HR01', subject_name: 'โฮมรูม', theory: '1', practice: '0', credit: '0' },
      { subject_id: 'ACT01', subject_name: 'กิจกรรมองค์การวิชาชีพ', theory: '0', practice: '2', credit: '0' },
      { subject_id: '30000-1101', subject_name: 'ภาษาไทยเพื่ออาชีพ', theory: '2', practice: '0', credit: '2' },
      { subject_id: '30000-1201', subject_name: 'ภาษาอังกฤษเพื่อการสื่อสาร', theory: '2', practice: '0', credit: '2' },
      { subject_id: '30204-2001', subject_name: 'การเขียนโปรแกรมคอมพิวเตอร์', theory: '1', practice: '3', credit: '3' },
      { subject_id: '30204-2002', subject_name: 'ระบบฐานข้อมูลเบื้องต้น', theory: '1', practice: '2', credit: '2' },
    ],
  },
  timeslot: {
    titleTh: 'ช่วงเวลาเรียน',
    titleEn: 'Timeslots',
    descriptionTh: 'ตารางวันและคาบเรียนทั้งหมดใน 1 สัปดาห์ (Mon–Fri, คาบ 5 คือพักกลางวัน)',
    descriptionEn: 'Weekly days and periods (Mon–Fri; period 5 is lunch break).',
    columnGuides: [
      { name: 'timeslot_id', required: true, type: 'string', example: '1', descriptionTh: 'รหัสช่วงเวลา (ห้ามซ้ำ)', descriptionEn: 'Unique timeslot ID' },
      { name: 'day', required: true, type: 'enum(Mon..Fri)', example: 'Mon', descriptionTh: 'วัน: Mon, Tue, Wed, Thu, Fri', descriptionEn: 'Day: Mon, Tue, Wed, Thu, Fri' },
      { name: 'period', required: true, type: 'integer', example: '1', descriptionTh: 'เลขคาบเรียน (1–10 หรือ 1–12; คาบ 5 พักเที่ยง)', descriptionEn: 'Period number (period 5 is lunch)' },
      { name: 'start', required: true, type: 'HH:MM', example: '08:00', descriptionTh: 'เวลาเริ่มคาบ', descriptionEn: 'Start time (HH:MM)' },
      { name: 'end', required: true, type: 'HH:MM', example: '09:00', descriptionTh: 'เวลาสิ้นสุดคาบ', descriptionEn: 'End time (HH:MM)' },
    ],
    sampleRows: buildSampleTimeslotRows(),
  },
  teach: {
    titleTh: 'สิทธิ์การสอนของครู',
    titleEn: 'Teacher Eligibility',
    descriptionTh: 'จับคู่ว่าครูคนใดมีสิทธิ์สอนรายวิชาใดได้บ้าง',
    descriptionEn: 'Maps which teachers are eligible to teach each subject.',
    columnGuides: [
      { name: 'teacher_id', required: true, type: 'teacher_id', example: 'NT01', descriptionTh: 'รหัสครูผู้สอน (ต้องมีใน teacher.csv)', descriptionEn: 'Teacher ID (must exist in teacher.csv)' },
      { name: 'subject_id', required: true, type: 'subject_id', example: 'HR01', descriptionTh: 'รหัสวิชา (ต้องมีใน subject.csv)', descriptionEn: 'Subject ID (must exist in subject.csv)' },
    ],
    sampleRows: [
      { teacher_id: 'NT01', subject_id: 'HR01' },
      { teacher_id: 'NT02', subject_id: 'HR01' },
      { teacher_id: 'NT03', subject_id: 'ACT01' },
      { teacher_id: 'NT04', subject_id: 'ACT01' },
      { teacher_id: 'NT01', subject_id: '30000-1101' },
      { teacher_id: 'NT02', subject_id: '30000-1101' },
      { teacher_id: 'NT02', subject_id: '30000-1201' },
      { teacher_id: 'NT04', subject_id: '30000-1201' },
      { teacher_id: 'NT01', subject_id: '30204-2001' },
      { teacher_id: 'NT03', subject_id: '30204-2001' },
      { teacher_id: 'NT03', subject_id: '30204-2002' },
      { teacher_id: 'NT04', subject_id: '30204-2002' },
    ],
  },
  register: {
    titleTh: 'การลงทะเบียนเรียน',
    titleEn: 'Course Registrations',
    descriptionTh: 'จับคู่ว่ากลุ่มเรียนใดต้องลงทะเบียนเรียนรายวิชาใดบ้างในภาคเรียนนี้',
    descriptionEn: 'Maps which subjects each student group must take.',
    columnGuides: [
      { name: 'group_id', required: true, type: 'group_id', example: 'NG01', descriptionTh: 'รหัสกลุ่มเรียน (ต้องมีใน student_group.csv)', descriptionEn: 'Group ID (must exist in student_group.csv)' },
      { name: 'subject_id', required: true, type: 'subject_id', example: '30000-1101', descriptionTh: 'รหัสวิชา (ต้องมีใน subject.csv)', descriptionEn: 'Subject ID (must exist in subject.csv)' },
    ],
    sampleRows: [
      { group_id: 'NG01', subject_id: 'HR01' },
      { group_id: 'NG01', subject_id: 'ACT01' },
      { group_id: 'NG01', subject_id: '30000-1101' },
      { group_id: 'NG01', subject_id: '30000-1201' },
      { group_id: 'NG01', subject_id: '30204-2001' },
      { group_id: 'NG01', subject_id: '30204-2002' },
      { group_id: 'NG02', subject_id: 'HR01' },
      { group_id: 'NG02', subject_id: 'ACT01' },
      { group_id: 'NG02', subject_id: '30000-1101' },
      { group_id: 'NG02', subject_id: '30000-1201' },
      { group_id: 'NG02', subject_id: '30204-2001' },
      { group_id: 'NG02', subject_id: '30204-2002' },
    ],
  },
}

export function getDatasetTemplates() {
  const templates = {}
  for (const type of TABLE_TYPES) {
    const schema = TABLE_SCHEMAS[type]
    const guide = TABLE_GUIDES[type]
    const previewRows = (guide?.sampleRows || [schema.sampleRow]).slice(0, 5)
    templates[type] = {
      type,
      fileName: schema.fileName,
      titleTh: guide?.titleTh || type,
      titleEn: guide?.titleEn || type,
      descriptionTh: guide?.descriptionTh || '',
      descriptionEn: guide?.descriptionEn || '',
      columns: schema.requiredColumns,
      columnGuides: guide?.columnGuides || [],
      sampleRows: previewRows,
      rowCount: previewRows.length,
      csv: rowsToCsv(schema.requiredColumns, previewRows, false),
      downloadUrl: `/api/datasets/templates?type=${type}&format=csv`,
      sampleDownloadUrl: `/api/datasets/samples?type=${type}&format=csv`,
    }
  }
  return templates
}

export function getSampleDatasetPack() {
  const templates = {}
  const files = []
  for (const type of TABLE_TYPES) {
    const schema = TABLE_SCHEMAS[type]
    const guide = TABLE_GUIDES[type]
    const rows = guide?.sampleRows || [schema.sampleRow]
    const csv = rowsToCsv(schema.requiredColumns, rows, false)
    const entry = {
      type,
      fileName: schema.fileName,
      titleTh: guide?.titleTh || type,
      titleEn: guide?.titleEn || type,
      descriptionTh: guide?.descriptionTh || '',
      descriptionEn: guide?.descriptionEn || '',
      columns: schema.requiredColumns,
      columnGuides: guide?.columnGuides || [],
      rowCount: rows.length,
      sampleRows: rows.slice(0, 6),
      rows,
      csv,
      downloadUrl: `/api/datasets/samples?type=${type}&format=csv`,
    }
    templates[type] = entry
    files.push(entry)
  }
  return {
    name: 'ชุดข้อมูลตัวอย่างพร้อมจัดตาราง (AI60-03 Sample)',
    descriptionTh: 'ชุดข้อมูลตัวอย่างครบทั้ง 7 ไฟล์ พร้อมนำเข้าและทดลองจัดตารางได้ทันที รองรับเงื่อนไข A–E ครบทุกข้อ',
    descriptionEn: 'Complete 7-file sample dataset ready for immediate import and scheduling under all rules A–E.',
    tableTypes: TABLE_TYPES,
    files,
    templates,
  }
}

/**
 * Build advisor lookup list and advisor-enriched student groups from dataset tables + decisions.
 */
export function buildAdvisorsSummary(tables = {}, decisions = {}) {
  const teacherMap = new Map(
    (tables.teacher?.rows || []).map((t) => [
      String(t.teacher_id || '').trim(),
      {
        teacher_id: String(t.teacher_id || '').trim(),
        teacher_name: String(t.teacher_name || '').trim(),
        role: String(t.role || '').trim(),
      },
    ])
  )
  const advisorOverrides = decisions?.advisorMap || {}
  const advisorBuckets = new Map()
  const enrichedGroups = []

  for (const g of tables.student_group?.rows || []) {
    const gid = String(g.group_id || '').trim()
    if (!gid) continue
    const advisorId = String(advisorOverrides[gid] || g.advisor || '').trim()
    const advisorInfo = teacherMap.get(advisorId) || null
    const advisorName = advisorInfo?.teacher_name || ''
    const enriched = {
      ...g,
      group_id: gid,
      advisor: advisorId,
      advisor_id: advisorId,
      advisor_name: advisorName,
      advisor_role: advisorInfo?.role || '',
    }
    enrichedGroups.push(enriched)

    if (advisorId) {
      if (!advisorBuckets.has(advisorId)) {
        advisorBuckets.set(advisorId, {
          teacher_id: advisorId,
          advisor_id: advisorId,
          teacher_name: advisorName,
          advisor_name: advisorName,
          role: advisorInfo?.role || '',
          group_ids: [],
          groups: [],
        })
      }
      const bucket = advisorBuckets.get(advisorId)
      bucket.group_ids.push(gid)
      bucket.groups.push({
        group_id: gid,
        group_name: String(g.group_name || '').trim(),
        student_count: Number.parseInt(String(g.student_count ?? '0'), 10) || 0,
      })
    }
  }

  const advisors = [...advisorBuckets.values()].sort((a, b) =>
    a.teacher_id.localeCompare(b.teacher_id)
  )
  return { advisors, enrichedGroups }
}

/**
 * Normalize incoming file payload into canonical { columns, rows, sourceName, sheet } per table type.
 */
export function normalizeImportedFiles(files) {
  const normalized = {}
  const unknownTypes = []

  for (const file of files || []) {
    const type = String(file?.type || '').trim().toLowerCase()
    if (!TABLE_SCHEMAS[type]) {
      unknownTypes.push(type || '(empty)')
      continue
    }

    let headers = []
    let rows = []

    if (typeof file.csvText === 'string') {
      const parsed = parseCsvText(file.csvText)
      headers = parsed.headers
      rows = parsed.rows
    } else {
      headers = Array.isArray(file.headers)
        ? file.headers.map(cleanHeader).filter(Boolean)
        : Array.isArray(file.columns)
          ? file.columns.map(cleanHeader).filter(Boolean)
          : []

      const rawRows = Array.isArray(file.rows) ? file.rows : []
      if (headers.length === 0 && rawRows.length > 0 && !Array.isArray(rawRows[0])) {
        headers = Object.keys(rawRows[0]).map(cleanHeader)
      }

      rows = rawRows.map((rawRow) => {
        const obj = {}
        if (Array.isArray(rawRow)) {
          headers.forEach((h, idx) => {
            obj[h] = cellToString(rawRow[idx])
          })
        } else if (rawRow && typeof rawRow === 'object') {
          const cleanedEntries = Object.entries(rawRow).map(([k, v]) => [cleanHeader(k), cellToString(v)])
          const map = new Map(cleanedEntries)
          const allCols = headers.length > 0 ? headers : cleanedEntries.map(([k]) => k)
          for (const col of allCols) {
            obj[col] = map.has(col) ? map.get(col) : ''
          }
        }
        return obj
      })
    }

    normalized[type] = {
      type,
      sourceName: String(file.sourceName || TABLE_SCHEMAS[type].fileName),
      sheet: file.sheet ? String(file.sheet) : null,
      columns: headers.length > 0 ? headers : [...TABLE_SCHEMAS[type].requiredColumns],
      rows,
    }
  }

  return { tables: normalized, unknownTypes }
}

/**
 * Validate all 7 tables against AI60-03 schema, FK integrity, and scheduling feasibility.
 * Returns issues, non-destructive cleansing suggestions, counts, summary, and homeroom options.
 */
export function validateDatasetTables(tables, decisions = {}) {
  const issues = []
  const suggestions = []

  const addIssue = (item) => {
    issues.push({
      id: `iss_${stableHash([item.code, item.table, item.rowIndex, item.field, item.value])}`,
      ...item,
    })
  }

  const addSuggestion = (item) => {
    suggestions.push({
      id: `sug_${stableHash([item.category, item.table, item.rowIndex, item.field, item.originalValue, item.suggestedValue])}`,
      ...item,
    })
  }

  // 1. Check required tables & required columns
  for (const type of TABLE_TYPES) {
    const schema = TABLE_SCHEMAS[type]
    const table = tables?.[type]
    if (!table) {
      addIssue({
        severity: 'error',
        code: 'MISSING_TABLE',
        table: type,
        rowIndex: null,
        rowOrId: schema.fileName,
        field: null,
        value: null,
        message: `ไม่พบข้อมูลตาราง ${type} (${schema.fileName})`,
        guidance: `กรุณาอัปโหลดไฟล์ ${schema.fileName} ที่มีคอลัมน์ ${schema.requiredColumns.join(', ')}`,
      })
      continue
    }

    const colSet = new Set(table.columns || [])
    const missingCols = schema.requiredColumns.filter((c) => !colSet.has(c))
    if (missingCols.length > 0) {
      addIssue({
        severity: 'error',
        code: 'MISSING_COLUMNS',
        table: type,
        rowIndex: null,
        rowOrId: schema.fileName,
        field: missingCols.join(','),
        value: null,
        message: `ตาราง ${type} ขาดคอลัมน์บังคับ: ${missingCols.join(', ')}`,
        guidance: `ตรวจสอบแถวหัวตารางของ ${schema.fileName} ให้ครบทั้ง ${schema.requiredColumns.join(', ')}`,
      })
    }

    if (!Array.isArray(table.rows) || table.rows.length === 0) {
      addIssue({
        severity: 'error',
        code: 'EMPTY_TABLE',
        table: type,
        rowIndex: null,
        rowOrId: schema.fileName,
        field: null,
        value: null,
        message: `ตาราง ${type} ไม่มีแถวข้อมูล`,
        guidance: `กรุณาตรวจสอบไฟล์ ${schema.fileName} และเพิ่มข้อมูลอย่างน้อย 1 แถว`,
      })
    }
  }

  // Helper to get rows safely
  const getRows = (type) => (Array.isArray(tables?.[type]?.rows) ? tables[type].rows : [])

  // 2. Per-table cell checks, whitespace/decimal/enum suggestions, duplicate key detection
  for (const type of TABLE_TYPES) {
    const schema = TABLE_SCHEMAS[type]
    const rows = getRows(type)
    const seenKeys = new Map()

    rows.forEach((row, idx) => {
      const rowNum = idx + 1
      const pkRaw = schema.primaryKey.map((k) => String(row?.[k] ?? '').trim()).join(':')
      const rowOrId = pkRaw || `row:${rowNum}`

      for (const col of schema.requiredColumns) {
        const raw = cellToString(row?.[col])
        const trimmed = raw.trim()

        if (trimmed === '') {
          addIssue({
            severity: 'error',
            code: 'EMPTY_REQUIRED_FIELD',
            table: type,
            rowIndex: idx,
            rowOrId,
            field: col,
            value: raw,
            message: `ตาราง ${type} แถวที่ ${rowNum} ฟิลด์ ${col} เป็นค่าว่าง`,
            guidance: `กรุณากรอกค่า ${col} ให้ครบถ้วนก่อนจัดตาราง`,
          })
          continue
        }

        if (raw !== trimmed) {
          addIssue({
            severity: 'warning',
            code: 'WHITESPACE_VALUE',
            table: type,
            rowIndex: idx,
            rowOrId,
            field: col,
            value: raw,
            message: `ตาราง ${type} แถวที่ ${rowNum} ฟิลด์ ${col} มีช่องว่างหัวหรือท้าย ("${raw}")`,
            guidance: `สามารถกดยืนยันคำแนะนำเพื่อตัดช่องว่างหัว-ท้ายออกอัตโนมัติ`,
          })
          addSuggestion({
            category: 'TRIM_WHITESPACE',
            table: type,
            rowIndex: idx,
            rowOrId,
            field: col,
            originalValue: raw,
            suggestedValue: trimmed,
            reason: 'ตัดช่องว่างหัว-ท้ายออกจากค่าข้อมูล',
          })
        }

        if (schema.intColumns.includes(col)) {
          if (isDecimalIntegerString(trimmed)) {
            const fixed = String(Number.parseInt(trimmed, 10))
            addIssue({
              severity: 'warning',
              code: 'DECIMAL_INTEGER_STRING',
              table: type,
              rowIndex: idx,
              rowOrId,
              field: col,
              value: trimmed,
              message: `ตาราง ${type} แถวที่ ${rowNum} ฟิลด์ ${col} มีทศนิยม .0 (${trimmed})`,
              guidance: `เปลี่ยนจาก "${trimmed}" เป็นจำนวนเต็ม "${fixed}"`,
            })
            addSuggestion({
              category: 'INTEGER_STRING_FORMAT',
              table: type,
              rowIndex: idx,
              rowOrId,
              field: col,
              originalValue: raw,
              suggestedValue: fixed,
              reason: 'แปลงเลขทศนิยม .0 จาก Excel เป็นจำนวนเต็ม',
            })
          } else {
            const n = parseStrictInt(trimmed)
            if (n === null) {
              addIssue({
                severity: 'error',
                code: 'INVALID_INTEGER',
                table: type,
                rowIndex: idx,
                rowOrId,
                field: col,
                value: trimmed,
                message: `ตาราง ${type} แถวที่ ${rowNum} ฟิลด์ ${col} ต้องเป็นจำนวนเต็ม (พบ "${trimmed}")`,
                guidance: `แก้ไขค่า ${col} ให้เป็นตัวเลขจำนวนเต็ม`,
              })
            } else if ((col === 'capacity' || col === 'student_count' || col === 'period') && n <= 0) {
              addIssue({
                severity: 'error',
                code: 'NON_POSITIVE_INTEGER',
                table: type,
                rowIndex: idx,
                rowOrId,
                field: col,
                value: trimmed,
                message: `ตาราง ${type} แถวที่ ${rowNum} ฟิลด์ ${col} ต้องมากกว่า 0 (พบ ${n})`,
                guidance: `ตรวจสอบค่า ${col} ให้มากกว่า 0`,
              })
            } else if ((col === 'theory' || col === 'practice' || col === 'credit') && n < 0) {
              addIssue({
                severity: 'error',
                code: 'NEGATIVE_INTEGER',
                table: type,
                rowIndex: idx,
                rowOrId,
                field: col,
                value: trimmed,
                message: `ตาราง ${type} แถวที่ ${rowNum} ฟิลด์ ${col} ต้องไม่ติดลบ (พบ ${n})`,
                guidance: `แก้ไขค่า ${col} ให้มากกว่าหรือเท่ากับ 0`,
              })
            }
          }
        }
      }

      // Enum checks
      if (type === 'teacher') {
        const roleRaw = cellToString(row?.role)
        const roleTrim = roleRaw.trim()
        if (roleTrim && roleTrim !== 'Leader' && roleTrim !== 'Teacher') {
          const canonical = VALID_ROLES.get(roleTrim.toLowerCase())
          if (canonical) {
            addIssue({
              severity: 'warning',
              code: 'ROLE_CASING',
              table: 'teacher',
              rowIndex: idx,
              rowOrId,
              field: 'role',
              value: roleRaw,
              message: `บทบาทครูแถวที่ ${rowNum} ควรเป็น "${canonical}" (พบ "${roleRaw}")`,
              guidance: `ปรับตัวพิมพ์ให้เป็น "${canonical}"`,
            })
            addSuggestion({
              category: 'NORMALIZE_ENUM',
              table: 'teacher',
              rowIndex: idx,
              rowOrId,
              field: 'role',
              originalValue: roleRaw,
              suggestedValue: canonical,
              reason: `ปรับรูปแบบ role เป็น ${canonical}`,
            })
          } else {
            addIssue({
              severity: 'error',
              code: 'INVALID_ROLE',
              table: 'teacher',
              rowIndex: idx,
              rowOrId,
              field: 'role',
              value: roleRaw,
              message: `บทบาทครูไม่ถูกต้อง: "${roleRaw}" (ต้องเป็น Leader หรือ Teacher)`,
              guidance: `แก้ไข role ใน teacher.csv เป็น "Leader" หรือ "Teacher"`,
            })
          }
        }
      }

      if (type === 'room') {
        const rtRaw = cellToString(row?.room_type)
        const rtTrim = rtRaw.trim()
        if (rtTrim && rtTrim !== 'Theory' && rtTrim !== 'Lab') {
          const canonical = VALID_ROOM_TYPES.get(rtTrim.toLowerCase())
          if (canonical) {
            addIssue({
              severity: 'warning',
              code: 'ROOM_TYPE_CASING',
              table: 'room',
              rowIndex: idx,
              rowOrId,
              field: 'room_type',
              value: rtRaw,
              message: `ประเภทห้องแถวที่ ${rowNum} ควรเป็น "${canonical}" (พบ "${rtRaw}")`,
              guidance: `ปรับประเภทห้องให้เป็น "${canonical}"`,
            })
            addSuggestion({
              category: 'NORMALIZE_ENUM',
              table: 'room',
              rowIndex: idx,
              rowOrId,
              field: 'room_type',
              originalValue: rtRaw,
              suggestedValue: canonical,
              reason: `ปรับรูปแบบ room_type เป็น ${canonical}`,
            })
          } else {
            addIssue({
              severity: 'error',
              code: 'INVALID_ROOM_TYPE',
              table: 'room',
              rowIndex: idx,
              rowOrId,
              field: 'room_type',
              value: rtRaw,
              message: `ประเภทห้องไม่ถูกต้อง: "${rtRaw}" (ต้องเป็น Theory หรือ Lab)`,
              guidance: `แก้ไข room_type ใน room.csv เป็น "Theory" หรือ "Lab"`,
            })
          }
        }
      }

      if (type === 'timeslot') {
        const dayRaw = cellToString(row?.day)
        const dayTrim = dayRaw.trim()
        if (dayTrim && !DAY_ORDER.includes(dayTrim)) {
          const canonical = VALID_DAYS.get(dayTrim.toLowerCase())
          if (canonical) {
            addIssue({
              severity: 'warning',
              code: 'DAY_FORMAT',
              table: 'timeslot',
              rowIndex: idx,
              rowOrId,
              field: 'day',
              value: dayRaw,
              message: `ชื่อวันใน timeslot แถวที่ ${rowNum} ควรเป็น "${canonical}" (พบ "${dayRaw}")`,
              guidance: `ปรับชื่อวันให้เป็นมาตรฐาน Mon–Fri`,
            })
            addSuggestion({
              category: 'NORMALIZE_ENUM',
              table: 'timeslot',
              rowIndex: idx,
              rowOrId,
              field: 'day',
              originalValue: dayRaw,
              suggestedValue: canonical,
              reason: `ปรับรูปแบบชื่อวันเป็น ${canonical}`,
            })
          } else {
            addIssue({
              severity: 'error',
              code: 'INVALID_DAY',
              table: 'timeslot',
              rowIndex: idx,
              rowOrId,
              field: 'day',
              value: dayRaw,
              message: `ชื่อวันใน timeslot ไม่ถูกต้อง: "${dayRaw}"`,
              guidance: `ใช้ชื่อวัน Mon, Tue, Wed, Thu หรือ Fri`,
            })
          }
        }
      }

      if (type === 'subject') {
        const th = parseStrictInt(row?.theory)
        const pr = parseStrictInt(row?.practice)
        if (th !== null && pr !== null && th + pr <= 0) {
          addIssue({
            severity: 'error',
            code: 'ZERO_PERIOD_SUBJECT',
            table: 'subject',
            rowIndex: idx,
            rowOrId,
            field: 'theory,practice',
            value: `${th}+${pr}`,
            message: `รายวิชา ${rowOrId} มีผลรวมคาบ theory + practice เท่ากับ 0`,
            guidance: `ตรวจสอบค่า theory และ practice ใน subject.csv ให้รวมกันมากกว่า 0`,
          })
        }
      }

      // Duplicate key checks
      if (pkRaw && !pkRaw.startsWith(':') && !pkRaw.endsWith(':')) {
        if (seenKeys.has(pkRaw)) {
          const firstRow = seenKeys.get(pkRaw) + 1
          const isPairTable = type === 'teach' || type === 'register'
          addIssue({
            severity: 'error',
            code: 'DUPLICATE_KEY',
            table: type,
            rowIndex: idx,
            rowOrId,
            field: schema.primaryKey.join('+'),
            value: pkRaw,
            message: `พบคีย์ซ้ำ "${pkRaw}" ในตาราง ${type} แถวที่ ${rowNum} (ซ้ำกับแถวที่ ${firstRow})`,
            guidance: isPairTable
              ? `สามารถลบแถวซ้ำนี้ออกได้ผ่านรายการคำแนะนำแก้ไข`
              : `ตรวจสอบและแก้ไขรหัสที่ซ้ำในตาราง ${type}`,
          })
          if (isPairTable) {
            addSuggestion({
              category: 'REMOVE_DUPLICATE_ROW',
              table: type,
              rowIndex: idx,
              rowOrId,
              field: schema.primaryKey.join('+'),
              originalValue: pkRaw,
              suggestedValue: '(ลบแถวซ้ำ)',
              reason: `ลบแถวที่ซ้ำกับแถวที่ ${firstRow}`,
            })
          }
        } else {
          seenKeys.set(pkRaw, idx)
        }
      }
    })
  }

  // 3. Cross-table referential integrity & feasibility
  const teachers = getRows('teacher')
  const rooms = getRows('room')
  const groups = getRows('student_group')
  const teachRows = getRows('teach')
  const timeslots = getRows('timeslot')
  const regRows = getRows('register')
  const subjects = getRows('subject')

  const teacherMap = new Map(teachers.map((t) => [String(t.teacher_id || '').trim(), t]))
  const subjectMap = new Map(subjects.map((s) => [String(s.subject_id || '').trim(), s]))
  const groupMap = new Map(groups.map((g) => [String(g.group_id || '').trim(), g]))

  const eligibleBySubject = new Map()
  teachRows.forEach((row, idx) => {
    const tid = String(row.teacher_id || '').trim()
    const sid = String(row.subject_id || '').trim()
    const rowNum = idx + 1
    if (tid && !teacherMap.has(tid)) {
      addIssue({
        severity: 'error',
        code: 'UNKNOWN_TEACHER_REF',
        table: 'teach',
        rowIndex: idx,
        rowOrId: `${tid}:${sid}`,
        field: 'teacher_id',
        value: tid,
        message: `teach แถวที่ ${rowNum} อ้างถึงรหัสครู "${tid}" ที่ไม่มีใน teacher.csv`,
        guidance: `เพิ่มครู "${tid}" ใน teacher.csv หรือแก้ไขรหัสครูใน teach.csv`,
      })
    }
    if (sid && !subjectMap.has(sid)) {
      addIssue({
        severity: 'error',
        code: 'UNKNOWN_SUBJECT_REF',
        table: 'teach',
        rowIndex: idx,
        rowOrId: `${tid}:${sid}`,
        field: 'subject_id',
        value: sid,
        message: `teach แถวที่ ${rowNum} อ้างถึงรหัสวิชา "${sid}" ที่ไม่มีใน subject.csv`,
        guidance: `เพิ่มวิชา "${sid}" ใน subject.csv หรือแก้ไขรหัสวิชาใน teach.csv`,
      })
    }
    if (tid && sid) {
      if (!eligibleBySubject.has(sid)) eligibleBySubject.set(sid, new Set())
      eligibleBySubject.get(sid).add(tid)
    }
  })

  // Room capacity & types summary
  const roomCapacities = rooms
    .map((r) => ({
      id: String(r.room_id || '').trim(),
      type: String(r.room_type || '').trim(),
      cap: parseStrictInt(r.capacity) ?? 0,
    }))
    .filter((r) => r.cap > 0)

  const maxAnyCap = roomCapacities.reduce((m, r) => Math.max(m, r.cap), 0)
  const maxTheoryCap = roomCapacities
    .filter((r) => r.type === 'Theory')
    .reduce((m, r) => Math.max(m, r.cap), 0)
  const maxLabCap = roomCapacities
    .filter((r) => r.type === 'Lab')
    .reduce((m, r) => Math.max(m, r.cap), 0)

  // Timeslot availability (excluding lunch period 5)
  const teachingSlots = timeslots.filter((ts) => parseStrictInt(ts.period) !== 5)
  const availableSlotsPerWeek = teachingSlots.length

  // Check student_group advisors & capacities
  const advisorOverrides = decisions?.advisorMap || {}
  const hrTeachers = [...(eligibleBySubject.get('HR01') || [])]
  const homeroomOptions = []

  groups.forEach((g, idx) => {
    const gid = String(g.group_id || '').trim()
    const rawAdv = String(g.advisor || '').trim()
    const effectiveAdv = String(advisorOverrides[gid] || rawAdv).trim()
    const studentCount = parseStrictInt(g.student_count) ?? 0
    const rowNum = idx + 1

    const advisorValid = Boolean(effectiveAdv && teacherMap.has(effectiveAdv))
    const advisorTeachesHr = Boolean(effectiveAdv && eligibleBySubject.get('HR01')?.has(effectiveAdv))

    if (rawAdv && !teacherMap.has(rawAdv)) {
      addIssue({
        severity: 'error',
        code: 'UNKNOWN_ADVISOR_REF',
        table: 'student_group',
        rowIndex: idx,
        rowOrId: gid,
        field: 'advisor',
        value: rawAdv,
        message: `กลุ่ม ${gid} แถวที่ ${rowNum} ระบุครูที่ปรึกษา "${rawAdv}" ที่ไม่มีใน teacher.csv`,
        guidance: `แก้ไข advisor ใน student_group.csv ให้ตรงกับ teacher_id ที่มีอยู่ใน teacher.csv`,
      })
    } else if (advisorValid && subjectMap.has('HR01') && !advisorTeachesHr) {
      addIssue({
        severity: 'warning',
        code: 'ADVISOR_NOT_ELIGIBLE_FOR_HR01',
        table: 'student_group',
        rowIndex: idx,
        rowOrId: gid,
        field: 'advisor',
        value: effectiveAdv,
        message: `ครูที่ปรึกษา ${effectiveAdv} ของกลุ่ม ${gid} ยังไม่ได้ระบุสิทธิ์สอน HR01 ใน teach.csv`,
        guidance: `หากเปิดเงื่อนไข C (โฮมรูม) ต้องเพิ่มคู่ (${effectiveAdv}, HR01) ใน teach.csv`,
      })
    }

    if (studentCount > 0 && maxAnyCap > 0 && studentCount > maxAnyCap) {
      addIssue({
        severity: 'error',
        code: 'NO_ROOM_CAPACITY_FOR_GROUP',
        table: 'student_group',
        rowIndex: idx,
        rowOrId: gid,
        field: 'student_count',
        value: String(studentCount),
        message: `กลุ่ม ${gid} มีผู้เรียน ${studentCount} คน แต่ห้องที่ใหญ่ที่สุดมีความจุเพียง ${maxAnyCap} ที่นั่ง (ขัดเงื่อนไข H7)`,
        guidance: `ตรวจสอบ student_count ของกลุ่ม ${gid} หรือความจุห้องใน room.csv`,
      })
    } else if (studentCount > 0) {
      if (maxTheoryCap > 0 && studentCount > maxTheoryCap) {
        addIssue({
          severity: 'warning',
          code: 'NO_THEORY_ROOM_CAPACITY',
          table: 'student_group',
          rowIndex: idx,
          rowOrId: gid,
          field: 'student_count',
          value: String(studentCount),
          message: `กลุ่ม ${gid} (${studentCount} คน) เกินความจุสูงสุดของห้อง Theory (${maxTheoryCap}) หากเปิดเงื่อนไข A จะจัดห้องทฤษฎีไม่ได้`,
          guidance: `ตรวจสอบความจุห้อง Theory ใน room.csv`,
        })
      }
      if (maxLabCap > 0 && studentCount > maxLabCap) {
        addIssue({
          severity: 'warning',
          code: 'NO_LAB_ROOM_CAPACITY',
          table: 'student_group',
          rowIndex: idx,
          rowOrId: gid,
          field: 'student_count',
          value: String(studentCount),
          message: `กลุ่ม ${gid} (${studentCount} คน) เกินความจุสูงสุดของห้อง Lab (${maxLabCap}) หากเปิดเงื่อนไข A จะจัดห้องปฏิบัติไม่ได้`,
          guidance: `ตรวจสอบความจุห้อง Lab ใน room.csv`,
        })
      }
    }

    homeroomOptions.push({
      groupId: gid,
      groupName: String(g.group_name || '').trim(),
      rawAdvisor: rawAdv,
      resolvedAdvisor: advisorValid ? effectiveAdv : null,
      advisorValid,
      advisorTeachesHr,
      eligibleHrTeachers: hrTeachers,
    })
  })

  // Check registrations & workloads
  const periodsByGroup = new Map()
  const regsBySubject = new Map()
  let totalPeriods = 0

  regRows.forEach((row, idx) => {
    const gid = String(row.group_id || '').trim()
    const sid = String(row.subject_id || '').trim()
    const rowNum = idx + 1

    if (gid && !groupMap.has(gid)) {
      addIssue({
        severity: 'error',
        code: 'UNKNOWN_GROUP_REF',
        table: 'register',
        rowIndex: idx,
        rowOrId: `${gid}:${sid}`,
        field: 'group_id',
        value: gid,
        message: `register แถวที่ ${rowNum} อ้างถึงรหัสกลุ่ม "${gid}" ที่ไม่มีใน student_group.csv`,
        guidance: `เพิ่มกลุ่ม "${gid}" ใน student_group.csv หรือแก้ไขใน register.csv`,
      })
    }
    if (sid && !subjectMap.has(sid)) {
      addIssue({
        severity: 'error',
        code: 'UNKNOWN_SUBJECT_REF',
        table: 'register',
        rowIndex: idx,
        rowOrId: `${gid}:${sid}`,
        field: 'subject_id',
        value: sid,
        message: `register แถวที่ ${rowNum} อ้างถึงรหัสวิชา "${sid}" ที่ไม่มีใน subject.csv`,
        guidance: `เพิ่มวิชา "${sid}" ใน subject.csv หรือแก้ไขใน register.csv`,
      })
    }

    if (gid && sid && subjectMap.has(sid)) {
      const subj = subjectMap.get(sid)
      const th = parseStrictInt(subj.theory) ?? 0
      const pr = parseStrictInt(subj.practice) ?? 0
      const p = Math.max(0, th + pr)
      totalPeriods += p
      periodsByGroup.set(gid, (periodsByGroup.get(gid) || 0) + p)
      regsBySubject.set(sid, (regsBySubject.get(sid) || 0) + 1)

      if (!eligibleBySubject.has(sid) || eligibleBySubject.get(sid).size === 0) {
        addIssue({
          severity: 'error',
          code: 'NO_ELIGIBLE_TEACHER',
          table: 'register',
          rowIndex: idx,
          rowOrId: `${gid}:${sid}`,
          field: 'subject_id',
          value: sid,
          message: `วิชา "${sid}" ที่กลุ่ม ${gid} ลงทะเบียน ไม่มีครูที่มีสิทธิ์สอนใน teach.csv`,
          guidance: `เพิ่มครูผู้มีสิทธิ์สอนวิชา "${sid}" ใน teach.csv`,
        })
      }
    }
  })

  for (const [gid, periods] of periodsByGroup.entries()) {
    if (availableSlotsPerWeek > 0 && periods > availableSlotsPerWeek) {
      addIssue({
        severity: 'error',
        code: 'GROUP_WORKLOAD_EXCEEDS_SLOTS',
        table: 'register',
        rowIndex: null,
        rowOrId: gid,
        field: 'group_id',
        value: String(periods),
        message: `กลุ่ม ${gid} ลงทะเบียนรวม ${periods} คาบ ซึ่งเกินจำนวนคาบที่จัดได้ต่อสัปดาห์ (${availableSlotsPerWeek} คาบ)`,
        guidance: `ตรวจสอบจำนวนคาบ theory/practice หรือรายการลงทะเบียนของกลุ่ม ${gid}`,
      })
    }
  }

  const counts = {
    teacher: teachers.length,
    room: rooms.length,
    student_group: groups.length,
    teach: teachRows.length,
    timeslot: timeslots.length,
    register: regRows.length,
    subject: subjects.length,
    totalPeriods,
    availableSlotsPerWeek,
    leaders: teachers.filter((t) => String(t.role || '').trim() === 'Leader').length,
    theoryRooms: roomCapacities.filter((r) => r.type === 'Theory').length,
    labRooms: roomCapacities.filter((r) => r.type === 'Lab').length,
  }

  const groupWorkloads = groups.map((g) => {
    const gid = String(g.group_id || '').trim()
    return {
      groupId: gid,
      groupName: String(g.group_name || '').trim(),
      studentCount: parseStrictInt(g.student_count) ?? 0,
      advisor: String(advisorOverrides[gid] || g.advisor || '').trim(),
      registeredSubjects: regRows.filter((r) => String(r.group_id || '').trim() === gid).length,
      totalPeriods: periodsByGroup.get(gid) || 0,
    }
  })

  const blockingCount = issues.filter((i) => i.severity === 'error').length
  const warningCount = issues.filter((i) => i.severity === 'warning').length

  return {
    valid: blockingCount === 0,
    blockingCount,
    warningCount,
    counts,
    issues,
    suggestions,
    homeroomOptions,
    sharedCandidates: [], // H5 forbids shared/merged groups in AI60-03
    summary: {
      groupWorkloads,
      maxRoomCapacity: maxAnyCap,
      maxTheoryRoomCapacity: maxTheoryCap,
      maxLabRoomCapacity: maxLabCap,
    },
  }
}

/**
 * Apply selected cleansing suggestions non-destructively to a deep copy of working tables,
 * returning updated tables and new cleaningLog entries matching CLEANSING_LOG_TEMPLATE.csv.
 */
export function applySuggestionsToTables(tables, currentSuggestions, suggestionIds = []) {
  const wantedIds = new Set(Array.isArray(suggestionIds) ? suggestionIds.map(String) : [])
  const nextTables = structuredClone(tables)
  const newLogEntries = []

  const selected = currentSuggestions.filter((s) => wantedIds.has(s.id))

  // Apply cell edits first (non-row-removal), then delete duplicate rows in descending rowIndex order
  const cellEdits = selected.filter((s) => s.category !== 'REMOVE_DUPLICATE_ROW')
  const rowRemovals = selected
    .filter((s) => s.category === 'REMOVE_DUPLICATE_ROW')
    .sort((a, b) => b.rowIndex - a.rowIndex)

  const now = new Date().toISOString()

  for (const sug of cellEdits) {
    const table = nextTables[sug.table]
    if (!table || !table.rows[sug.rowIndex]) continue
    const row = table.rows[sug.rowIndex]
    const prev = cellToString(row[sug.field])
    if (prev === sug.suggestedValue) continue
    row[sug.field] = sug.suggestedValue
    newLogEntries.push({
      file: TABLE_SCHEMAS[sug.table]?.fileName || `${sug.table}.csv`,
      rowOrId: sug.rowOrId,
      field: sug.field,
      originalValue: prev,
      correctedValue: sug.suggestedValue,
      reason: sug.reason,
      committeeConfirmation: '',
      appliedAt: now,
    })
  }

  for (const sug of rowRemovals) {
    const table = nextTables[sug.table]
    if (!table || !table.rows[sug.rowIndex]) continue
    table.rows.splice(sug.rowIndex, 1)
    newLogEntries.push({
      file: TABLE_SCHEMAS[sug.table]?.fileName || `${sug.table}.csv`,
      rowOrId: sug.rowOrId,
      field: sug.field,
      originalValue: sug.originalValue,
      correctedValue: '(removed duplicate row)',
      reason: sug.reason,
      committeeConfirmation: '',
      appliedAt: now,
    })
  }

  return {
    tables: nextTables,
    appliedCount: newLogEntries.length,
    newLogEntries,
  }
}
