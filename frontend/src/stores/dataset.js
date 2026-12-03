import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { TYPES, TYPE_KEYS } from '../lib/schema'
import { summarize, validateAll } from '../lib/validate'

const KEY = 'ai60-draft'

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) ?? {} } catch { return {} }
}

export const useDataset = defineStore('dataset', () => {
  const draft = load()
  const tables = ref(draft.tables ?? {}) // type -> { columns, rows, sourceName }
  const log = ref(draft.log ?? [])
  const undoStack = ref([])
  const saveError = ref(false)

  const issues = computed(() => validateAll(tables.value))
  const errors = computed(() => issues.value.filter((i) => i.severity === 'error'))
  const warnings = computed(() => issues.value.filter((i) => i.severity === 'warning'))
  const summary = computed(() => summarize(tables.value))
  const allFilesReady = computed(() => TYPE_KEYS.every((k) => tables.value[k]))
  const ready = computed(() => allFilesReady.value && errors.value.length === 0)

  watch([tables, log], () => {
    try { localStorage.setItem(KEY, JSON.stringify({ tables: tables.value, log: log.value })); saveError.value = false }
    catch { saveError.value = true }
  }, { deep: true })

  function setTable(type, t) { tables.value[type] = t }
  function removeTable(type) { delete tables.value[type] }
  function clearAll() { tables.value = {}; log.value = []; undoStack.value = [] }

  function editCell(type, i, col, value) {
    const row = tables.value[type].rows[i]
    const old = row[col]
    if (old === value) return
    undoStack.value.push({ type, i, col, old })
    log.value.push({
      file: TYPES[type].file, row_or_id: `แถว ${i + 1}`, field: col, original_value: old, corrected_value: value,
      reason: 'ผู้แข่งขันแก้ไขในหน้าตรวจสอบข้อมูล', committee_confirmation: '',
    })
    row[col] = value
  }
  function undo() {
    const u = undoStack.value.pop()
    if (!u) return
    tables.value[u.type].rows[u.i][u.col] = u.old
    log.value.pop()
  }

  return { tables, log, issues, errors, warnings, summary, allFilesReady, ready, saveError, undoStack, setTable, removeTable, clearAll, editCell, undo }
})
