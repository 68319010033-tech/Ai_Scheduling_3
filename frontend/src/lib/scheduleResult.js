import { readonly, shallowRef } from 'vue'
import { COLS } from './checkSchedule'
import { useAuth } from '../stores/auth'
import { tr } from './preferences'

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

function normalizeRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.some((row) =>
    !row || COLS.some((key) => !['string', 'number'].includes(typeof row[key]) || String(row[key]).trim() === '')
  )) throw new Error(tr('API ส่งผลตารางไม่ครบ 5 ฟิลด์ หรือไม่มีคาบเรียน', 'API returned incomplete timetable rows'))
  return rows.map((row) => {
    const clean = Object.fromEntries(COLS.map((key) => [key, String(row[key]).trim()]))
    if (row.event_id != null && String(row.event_id).trim() !== '') clean.event_id = String(row.event_id).trim()
    if (row.advisor_id != null && String(row.advisor_id).trim() !== '') clean.advisor_id = String(row.advisor_id).trim()
    if (row.advisor_name != null && String(row.advisor_name).trim() !== '') clean.advisor_name = String(row.advisor_name).trim()
    return clean
  })
}

export async function fetchSchedule(id, options) {
  const data = await readJson(`/api/schedules/${encodeURIComponent(id)}`, options)
  const rows = normalizeRows(data.rows ?? data)
  return {
    rows,
    events: Array.isArray(data.events) ? data.events : [],
    name: data.name,
    seed: Number.isInteger(Number(data.seed)) ? Number(data.seed) : null,
    seedMode: data.seedMode || 'fixed',
    canUndo: Boolean(data.canUndo),
    undoDepth: Number.isFinite(Number(data.undoDepth)) ? Number(data.undoDepth) : 0,
    notices: Array.isArray(data.notices) ? data.notices : [],
    customConstraints: Array.isArray(data.customConstraints) ? data.customConstraints : [],
    rules: Object.fromEntries(Object.entries(RULE_IDS).map(([code, ruleId]) => [
      code, Array.isArray(data.enabledCodes) ? data.enabledCodes.includes(code) : Boolean(data.rules?.[ruleId] || data.rules?.[code]),
    ])),
    validation: data.validation,
    displayTables: data.lookups && {
      teacher: data.lookups.teachers,
      room: data.lookups.rooms,
      student_group: data.lookups.groups,
      advisors: Array.isArray(data.lookups.advisors) ? data.lookups.advisors : [],
      subject: data.lookups.subjects,
      timeslot: data.lookups.timeslots,
    },
  }
}

export function fetchAvailableSlots(scheduleId, payload, options = {}) {
  return readJson(`/api/schedules/${encodeURIComponent(scheduleId)}/available-slots`, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    body: JSON.stringify(payload),
  })
}

export async function editSchedule(scheduleId, payload, options = {}) {
  const data = await readJson(`/api/schedules/${encodeURIComponent(scheduleId)}/edit`, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    body: JSON.stringify(payload),
  })
  return {
    ...data,
    rows: normalizeRows(data.rows),
    events: Array.isArray(data.events) ? data.events : [],
    canUndo: Boolean(data.canUndo),
    undoDepth: Number.isFinite(Number(data.undoDepth)) ? Number(data.undoDepth) : 0,
    notices: Array.isArray(data.notices) ? data.notices : [],
  }
}

export async function undoScheduleEdit(scheduleId, options = {}) {
  const data = await readJson(`/api/schedules/${encodeURIComponent(scheduleId)}/undo`, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  })
  return {
    ...data,
    rows: normalizeRows(data.rows),
    events: Array.isArray(data.events) ? data.events : [],
    canUndo: Boolean(data.canUndo),
    undoDepth: Number.isFinite(Number(data.undoDepth)) ? Number(data.undoDepth) : 0,
  }
}
