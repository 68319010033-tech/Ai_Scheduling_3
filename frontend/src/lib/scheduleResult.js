import { shallowRef } from 'vue'
import { COLS } from './checkSchedule'

export const scheduleResult = shallowRef(null)

export const inputTables = (store) =>
  Object.fromEntries(Object.entries(store.tables).map(([key, table]) => [key, table.rows]))

export async function readJson(path, options) {
  const response = await fetch(path, options)
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error?.message ?? `HTTP ${response.status}`)
  if (!data) throw new Error('API ไม่ได้ส่งข้อมูล JSON')
  return data
}

export async function fetchSchedule(id, options) {
  const data = await readJson(`/api/schedules/${encodeURIComponent(id)}`, options)
  const rows = data.rows ?? data
  if (!Array.isArray(rows) || !rows.length || rows.some((row) =>
    !row || COLS.some((key) => !['string', 'number'].includes(typeof row[key]) || String(row[key]).trim() === '')
  )) throw new Error('API ส่งผลตารางไม่ครบ 5 ฟิลด์ หรือไม่มีคาบเรียน')
  return {
    rows: rows.map((row) => Object.fromEntries(COLS.map((key) => [key, String(row[key]).trim()]))),
    rules: data.rules,
  }
}
