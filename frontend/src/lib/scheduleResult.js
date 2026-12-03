import { readonly, shallowRef } from 'vue'
import { COLS } from './checkSchedule'

const STORAGE_KEY = 'ai60-schedule-v1'
function restoreSchedule() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY))
    return Array.isArray(saved?.rows) && saved.rows.length && typeof saved.name === 'string' ? saved : null
  } catch { return null }
}

const currentResult = shallowRef(restoreSchedule())
export const scheduleResult = readonly(currentResult)
const storageError = shallowRef(false)
export const scheduleStorageError = readonly(storageError)

export function saveScheduleResult(result) {
  currentResult.value = result
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(result))
    storageError.value = false
  } catch {
    storageError.value = true
    try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* storage is unavailable */ }
  }
}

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
