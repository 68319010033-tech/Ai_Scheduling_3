import { readonly, shallowRef } from 'vue'
import { COLS } from './checkSchedule'
import { useAuth } from '../stores/auth'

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
  currentResult.value = { ...result, ownerId: useAuth().user?.id }
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(currentResult.value))
    storageError.value = false
  } catch {
    storageError.value = true
    try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* storage is unavailable */ }
  }
}

export function clearScheduleResult() {
  currentResult.value = null
  storageError.value = false
  try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* storage is unavailable */ }
}

export const inputTables = (store) =>
  Object.fromEntries(Object.entries(store.tables).map(([key, table]) => [key, table.rows]))

export const readJson = (path, options) => useAuth().request(path, options)

const RULE_IDS = { A: 'room.type_match', B: 'teacher.leader_meeting', C: 'class.homeroom', D: 'time.activity_lock', E: 'block.consecutive_practice' }

export async function fetchSchedule(id, options) {
  const data = await readJson(`/api/schedules/${encodeURIComponent(id)}`, options)
  const rows = data.rows ?? data
  if (!Array.isArray(rows) || !rows.length || rows.some((row) =>
    !row || COLS.some((key) => !['string', 'number'].includes(typeof row[key]) || String(row[key]).trim() === '')
  )) throw new Error('API ส่งผลตารางไม่ครบ 5 ฟิลด์ หรือไม่มีคาบเรียน')
  return {
    rows: rows.map((row) => Object.fromEntries(COLS.map((key) => [key, String(row[key]).trim()]))),
    name: data.name,
    rules: Object.fromEntries(Object.entries(RULE_IDS).map(([code, ruleId]) => [
      code, Array.isArray(data.enabledCodes) ? data.enabledCodes.includes(code) : Boolean(data.rules?.[ruleId] || data.rules?.[code]),
    ])),
    validation: data.validation,
    displayTables: data.lookups && {
      teacher: data.lookups.teachers, room: data.lookups.rooms, student_group: data.lookups.groups,
      subject: data.lookups.subjects, timeslot: data.lookups.timeslots,
    },
  }
}
