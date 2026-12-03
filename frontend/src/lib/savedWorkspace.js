import { TYPE_KEYS, TYPES } from './schema'
import { COLS } from './checkSchedule'
import { readJson } from './scheduleResult'

const LOG_KEYS = ['file', 'row_or_id', 'field', 'original_value', 'corrected_value', 'reason', 'committee_confirmation']
const DISPLAY_TYPES = ['teacher', 'room', 'student_group', 'subject', 'timeslot']
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const scalar = (value) => typeof value === 'string' || typeof value === 'number'

export function datasetPayload(tables, name) {
  return {
    mode: 'commit',
    ...(name ? { name } : {}),
    files: TYPE_KEYS.map((type) => {
      const { sourceName, columns, rows } = tables[type]
      return { type, sourceName, headers: columns, rows }
    }),
  }
}

export function postJson(path, body, options = {}) {
  return readJson(path, {
    ...options, method: 'POST', headers: { 'Content-Type': 'application/json', ...options.headers },
    body: JSON.stringify(body),
  })
}

function cleanRows(rows, columns) {
  if (!Array.isArray(rows) || rows.some((row) => !object(row) || columns.some((col) => !scalar(row[col])))) {
    throw new Error('ข้อมูลแถวในไฟล์ไม่ตรงกับโครงสร้างที่กำหนด')
  }
  return rows.map((row) => Object.fromEntries(columns.map((col) => [col, String(row[col])])))
}

export function normalizeDraft(value) {
  if (!object(value?.tables) || Object.keys(value.tables).some((type) => !TYPE_KEYS.includes(type))) {
    throw new Error('ไฟล์ไม่มีชุดข้อมูลที่อ่านได้')
  }
  const tables = {}
  for (const type of TYPE_KEYS) {
    if (!(type in value.tables)) continue
    const table = value.tables[type]
    const { columns, file } = TYPES[type]
    if (!Array.isArray(table?.columns) || columns.some((key) => !table.columns.includes(key))) {
      throw new Error(`หัวตารางของ ${file} ไม่ครบ`)
    }
    tables[type] = { columns, rows: cleanRows(table.rows, columns), sourceName: typeof table.sourceName === 'string' ? table.sourceName : file }
  }
  const log = value.log ?? []
  if (!Array.isArray(log) || log.some((item) => !object(item))) throw new Error('บันทึกการแก้ไขในไฟล์ไม่ถูกต้อง')
  return { tables, log: log.map((item) => Object.fromEntries(LOG_KEYS.map((key) => [key, scalar(item[key]) ? String(item[key]) : '']))) }
}

function normalizeSchedule(value) {
  const rows = cleanRows(value?.rows, COLS)
  if (!rows.length || rows.some((row) => COLS.some((key) => !row[key].trim()))) throw new Error('ตารางในไฟล์ไม่มีคาบเรียนที่สมบูรณ์')
  if (!object(value.rules) || Object.values(value.rules).some((flag) => typeof flag !== 'boolean')) {
    throw new Error('เงื่อนไขของตารางในไฟล์ไม่ถูกต้อง')
  }
  const result = {
    name: typeof value.name === 'string' && value.name.trim() ? value.name : 'ตารางที่กู้คืน',
    rows,
    rules: Object.fromEntries([...('ABCDE')].map((key) => [key, value.rules[key] === true])),
  }
  if (value.displayTables != null) {
    if (!object(value.displayTables)) throw new Error('ข้อมูลประกอบตารางไม่ถูกต้อง')
    result.displayTables = Object.fromEntries(DISPLAY_TYPES.map((type) => [
      type, cleanRows(value.displayTables[type], TYPES[type].columns),
    ]))
  }
  if (value.tables != null) {
    if (!object(value.tables) || TYPE_KEYS.some((type) => !Array.isArray(value.tables[type]))) throw new Error('ชุดข้อมูลอ้างอิงของตารางไม่ครบ')
    result.tables = Object.fromEntries(TYPE_KEYS.map((type) => [type, cleanRows(value.tables[type], TYPES[type].columns)]))
  }
  return result
}

export function makeBackup(draft, schedule) {
  return {
    format: 'ai60-workspace', version: 1,
    draft: Object.keys(draft.tables).length ? normalizeDraft(draft) : null,
    schedule: schedule ? normalizeSchedule({ ...schedule, rules: schedule.rules ?? {} }) : null,
  }
}

export async function readBackup(file) {
  if (file.size > 20 * 1024 * 1024) throw new Error('ไฟล์สำรองต้องมีขนาดไม่เกิน 20 MB')
  const backup = JSON.parse(await file.text())
  if (backup?.format !== 'ai60-workspace' || backup.version !== 1 || !(backup.draft || backup.schedule)) {
    throw new Error('ไฟล์นี้ไม่ใช่ไฟล์สำรอง AI60 เวอร์ชันที่รองรับ')
  }
  return {
    draft: backup.draft ? normalizeDraft(backup.draft) : null,
    schedule: backup.schedule ? normalizeSchedule(backup.schedule) : null,
  }
}
