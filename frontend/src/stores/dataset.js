import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { TYPES, TYPE_KEYS } from '../lib/schema'
import { summarize, validateAll } from '../lib/validate'
import { clearScheduleResult } from '../lib/scheduleResult'

const KEY = 'ai60-draft'

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) ?? {} } catch { return {} }
}

export const useDataset = defineStore('dataset', () => {
  const draft = load()
  const tables = ref(draft.tables ?? {}) // type -> { columns, rows, sourceName }
  const log = ref(draft.log ?? [])
  const customConstraints = ref(Array.isArray(draft.customConstraints) ? draft.customConstraints : [])
  const undoStack = ref([])
  const serverSource = ref(null)
  const saveError = ref(false)

  const issues = computed(() => validateAll(tables.value))
  const errors = computed(() => issues.value.filter((i) => i.severity === 'error'))
  const warnings = computed(() => issues.value.filter((i) => i.severity === 'warning'))
  const summary = computed(() => summarize(tables.value))
  const allFilesReady = computed(() => TYPE_KEYS.every((k) => tables.value[k]))
  const ready = computed(() => allFilesReady.value && errors.value.length === 0)

  watch([tables, log, customConstraints], () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        tables: tables.value,
        log: log.value,
        customConstraints: customConstraints.value,
      }))
      saveError.value = false
    }
    catch { saveError.value = true }
  }, { deep: true })

  watch(tables, () => { serverSource.value = null }, { deep: true, flush: 'sync' })

  function replaceDraft(nextTables, nextLog = [], nextConstraints = []) {
    tables.value = nextTables
    log.value = nextLog
    customConstraints.value = Array.isArray(nextConstraints) ? nextConstraints : []
    undoStack.value = []
    clearScheduleResult()
  }

  function setCustomConstraints(list) {
    customConstraints.value = Array.isArray(list) ? list : []
  }

  function addCustomConstraint(item) {
    customConstraints.value = [...customConstraints.value, item]
  }

  function toggleCustomConstraint(id, enabled) {
    customConstraints.value = customConstraints.value.map((c) =>
      c.id === id ? { ...c, enabled: Boolean(enabled) } : c
    )
  }

  function removeCustomConstraint(id) {
    customConstraints.value = customConstraints.value.filter((c) => c.id !== id)
  }

  function setTable(type, t) {
    tables.value[type] = t
    undoStack.value = []
    clearScheduleResult()
  }
  function removeTable(type) {
    delete tables.value[type]
    undoStack.value = []
    clearScheduleResult()
  }
  function clearAll() {
    tables.value = {}
    log.value = []
    customConstraints.value = []
    undoStack.value = []
    clearScheduleResult()
  }

  function recordChange(action, field, original, corrected, reason) {
    undoStack.value.push(action)
    log.value.push({
      file: TYPES[action.type].file, row_or_id: `แถว ${action.i + 1}`, field,
      original_value: original, corrected_value: corrected, reason, committee_confirmation: '',
    })
  }

  function editCell(type, i, col, value, reason = 'ผู้แข่งขันแก้ไขในหน้าตรวจสอบข้อมูล') {
    const row = tables.value[type]?.rows[i]
    if (!row || row[col] === value) return
    recordChange({ kind: 'edit', type, i, col, old: row[col] }, col, row[col], value, reason)
    row[col] = value
  }

  function addRow(type, restored) {
    const table = tables.value[type]
    if (!table) return
    const i = table.rows.length
    const row = Object.fromEntries(table.columns.map((column) => [column, restored?.[column] ?? '']))
    table.rows.push(row)
    recordChange({ kind: 'add', type, i }, '*', '', JSON.stringify(row), restored ? 'ระบบกู้แถวที่ถูกลบตามที่ผู้ใช้ยืนยัน' : 'ผู้แข่งขันเพิ่มแถวในหน้าตรวจสอบข้อมูล')
    return i
  }

  function removeRow(type, i, reason = 'ผู้แข่งขันลบแถวในหน้าตรวจสอบข้อมูล') {
    const rows = tables.value[type]?.rows
    if (!rows?.[i]) return
    const [row] = rows.splice(i, 1)
    recordChange({ kind: 'remove', type, i, row }, '*', JSON.stringify(row), '', reason)
  }

  function undo() {
    const u = undoStack.value.pop()
    if (!u) return
    const rows = tables.value[u.type].rows
    if (u.kind === 'add') rows.splice(u.i, 1)
    else if (u.kind === 'remove') rows.splice(u.i, 0, u.row)
    else rows[u.i][u.col] = u.old
    log.value.pop()
  }

  return {
    tables, log, customConstraints, issues, errors, warnings, summary, allFilesReady, ready, saveError, undoStack, serverSource,
    replaceDraft, setCustomConstraints, addCustomConstraint, toggleCustomConstraint, removeCustomConstraint,
    setTable, removeTable, clearAll, editCell, addRow, removeRow, undo,
  }
})
