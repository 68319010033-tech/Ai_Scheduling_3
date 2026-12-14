<script setup>
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { AlertTriangle, CheckCircle2, Download, Plus, Sparkles, Trash2, Undo2, XCircle } from 'lucide-vue-next'
import { useDataset } from '../stores/dataset'
import { TYPES, TYPE_KEYS } from '../lib/schema'
import { suggestCorrection } from '../lib/autoCorrect'
import { downloadBlob, downloadCsv } from '../lib/csv'
import { createCleanedZip } from '../lib/exportCleaned'
import { tr } from '../lib/preferences'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import SavedDatasets from '../components/SavedDatasets.vue'

const confirmation = useTemplateRef('confirmation')
const store = useDataset()
const tab = ref(TYPE_KEYS.find((k) => store.tables[k]) ?? 'teacher')
const filter = ref('all') // all | error | warning
const search = ref('')
const page = ref(0)
const PAGE = 100
const focusKey = ref('')
const exporting = ref(false)
const exportError = ref('')

async function exportCleaned() {
  if (!store.ready || exporting.value) return
  exporting.value = true
  exportError.value = ''
  try {
    const tables = JSON.parse(JSON.stringify(store.tables))
    downloadBlob('cleaned-data.zip', await createCleanedZip(tables))
  } catch (error) {
    exportError.value = `${tr('ส่งออกข้อมูลไม่สำเร็จ', 'Export failed')} · ${error.message}`
  } finally {
    exporting.value = false
  }
}

const shownIssues = computed(() => store.issues.filter((i) => filter.value === 'all' || i.severity === filter.value))
const corrections = computed(() => new Map(shownIssues.value.map((issue) =>
  [issue, suggestCorrection(issue, store.tables, store.undoStack)]
)))
const fixableShown = computed(() => shownIssues.value.filter((issue) => Boolean(corrections.value.get(issue))))

function executeFix(issue, fix) {
  if (fix.removeBlank) {
    store.removeRow(issue.type, issue.row, 'ระบบลบแถวว่างตามที่ผู้ใช้ยืนยัน')
  } else if (fix.duplicateOf != null) {
    store.removeRow(issue.type, issue.row, 'ระบบลบแถวซ้ำตามที่ผู้ใช้ยืนยัน')
  } else if (fix.restored) {
    store.addRow(fix.target, fix.restored)
  } else {
    store.editCell(issue.type, issue.row, issue.column, fix.value, 'ระบบแก้ตามที่ผู้ใช้ยืนยัน')
  }
}

async function applyCorrection(issue) {
  const fix = corrections.value.get(issue)
  if (!fix) return
  const preview = fix.removeBlank
    ? tr(
        `ลบแถวว่างเปล่าใน ${issue.file} แถว ${issue.row + 1}`,
        `Delete blank row ${issue.row + 1} in ${issue.file}?`
      )
    : fix.duplicateOf != null
      ? tr(
          `ลบแถวซ้ำใน ${issue.file} แถว ${issue.row + 1} (ข้อมูลเหมือนกับแถว ${fix.duplicateOf + 1})`,
          `Delete duplicate row ${issue.row + 1} in ${issue.file} (identical to row ${fix.duplicateOf + 1})?`
        )
      : fix.restored
        ? tr(
            `กู้แถว ${fix.id} จากประวัติการลบกลับเข้า ${TYPES[fix.target].file} เพื่อใช้กับทุกรายการที่อ้างถึงรหัสนี้`,
            `Restore deleted row ${fix.id} back into ${TYPES[fix.target].file} for all referencing entries?`
          )
        : tr(
            `${issue.file} แถว ${issue.row + 1} · ${issue.column} จาก “${store.tables[issue.type].rows[issue.row][issue.column]}” เป็น “${fix.value}”`,
            `${issue.file} row ${issue.row + 1} · ${issue.column} from “${store.tables[issue.type].rows[issue.row][issue.column]}” to “${fix.value}”`
          )
  if (!await confirmation.value.ask(preview, tr('ยืนยันการแก้ไข', 'Apply Fix')) || corrections.value.get(issue) !== fix) return
  executeFix(issue, fix)
}

async function applyAllCorrections() {
  const count = fixableShown.value.length
  if (!count) return
  const ok = await confirmation.value.ask(
    tr(
      `ยืนยันให้ระบบแก้ไขรายการที่แก้ไขอัตโนมัติได้ทั้งหมด ${count} รายการ (รวมลบแถวซ้ำและปรับรูปแบบข้อมูล) หรือไม่? สามารถกดย้อนกลับได้ภายหลัง`,
      `Apply all ${count} automatic fix(es) (including removing exact duplicates and formatting values)? You can undo anytime.`
    ),
    tr(`แก้ทั้งหมด (${count})`, `Fix All (${count})`)
  )
  if (!ok) return
  // วนแก้ทีละรายการ: ทำการแก้รหัสหลักก่อน -> แก้ช่องข้อมูล -> ลบแถวซ้ำ/แถวว่างจากล่างขึ้นบนเพื่อกันเลขแถวเลื่อน
  for (let guard = 0; guard < 500; guard++) {
    const candidates = shownIssues.value
      .map((issue) => ({ issue, fix: suggestCorrection(issue, store.tables, store.undoStack) }))
      .filter((x) => x.fix)
    if (!candidates.length) break
    const primaryFix = candidates.find((x) => x.issue.suggestedValue)
    if (primaryFix) {
      executeFix(primaryFix.issue, primaryFix.fix)
      continue
    }
    const nonDelete = candidates.find((x) => x.fix.duplicateOf == null && !x.fix.removeBlank)
    if (nonDelete) {
      executeFix(nonDelete.issue, nonDelete.fix)
      continue
    }
    const bottomMost = candidates.reduce((best, cur) => (cur.issue.row > best.issue.row ? cur : best))
    executeFix(bottomMost.issue, bottomMost.fix)
  }
}

const countBy = (type, sev) => store.issues.filter((i) => i.type === type && i.severity === sev).length

// ตำแหน่งที่มีปัญหา -> ระดับความรุนแรง (error ชนะ warning)
const marks = computed(() => {
  const m = new Map()
  for (const i of store.issues) {
    if (i.row == null || !i.column) continue
    const k = `${i.type}:${i.row}:${i.column}`
    if (m.get(k) !== 'error') m.set(k, i.severity)
  }
  return m
})

const table = computed(() => store.tables[tab.value])
const rowsView = computed(() => {
  const q = search.value.trim().toLowerCase()
  const all = (table.value?.rows ?? []).map((row, i) => ({ row, i }))
  return q ? all.filter(({ row }) => Object.values(row).some((v) => String(v).toLowerCase().includes(q))) : all
})
const pages = computed(() => Math.max(1, Math.ceil(rowsView.value.length / PAGE)))
const pageRows = computed(() => rowsView.value.slice(page.value * PAGE, (page.value + 1) * PAGE))
watch([tab, search], () => (page.value = 0))
watch(pages, (count) => { page.value = Math.min(page.value, count - 1) })

async function focusCell(type, row, column) {
  tab.value = type
  search.value = ''
  await nextTick()
  page.value = Math.floor(row / PAGE)
  focusKey.value = `${type}:${row}:${column}`
  await nextTick()
  const el = document.getElementById(`cell-${focusKey.value}`)
  el?.scrollIntoView({ block: 'center' })
  el?.focus()
}

function goTo(issue) {
  if (issue.row == null) {
    tab.value = issue.type
    search.value = ''
    return
  }
  return focusCell(issue.type, issue.row, issue.column ?? store.tables[issue.type]?.columns[0])
}

function addRow() {
  const type = tab.value
  const row = store.addRow(type)
  if (row != null) return focusCell(type, row, store.tables[type].columns[0])
}

async function deleteRow(index) {
  const type = tab.value
  if (await confirmation.value.ask(
    tr(`ลบแถว ${index + 1} จาก ${TYPES[type].file} หรือไม่`, `Delete row ${index + 1} from ${TYPES[type].file}?`),
    tr('ลบแถว', 'Delete Row')
  )) store.removeRow(type, index)
}

const cellClass = (i, c) => {
  const s = marks.value.get(`${tab.value}:${i}:${c}`)
  return s === 'error' ? 'bg-red-50 ring-1 ring-red-400' : s === 'warning' ? 'bg-amber-50 ring-1 ring-amber-400' : ''
}
const LOG_COLS = ['file', 'row_or_id', 'field', 'original_value', 'corrected_value', 'reason', 'committee_confirmation']
const filterOptions = computed(() => [
  ['all', tr('ทั้งหมด', 'All')],
  ['error', tr('ข้อผิดพลาด', 'Errors')],
  ['warning', tr('คำเตือน', 'Warnings')],
])
</script>

<template>
  <ActionModal ref="confirmation" />
  <div class="workspace">
  <WorkflowHeader
    :title="tr('ตรวจสอบข้อมูล', 'Validate Data')"
    :description="tr('ตรวจความถูกต้องของรหัสอ้างอิง สิทธิ์การสอน ความจุห้อง และจำนวนคาบก่อนจัดตาราง', 'Verify references, teaching eligibility, room capacities, and weekly periods before generating.')"
  />
  <div class="flex flex-wrap items-center gap-4 rounded-2xl border p-5" :class="store.ready ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'" aria-live="polite">
    <span class="icon-tile !bg-white" :class="store.ready ? '!text-primary-700' : '!text-amber-700'"><CheckCircle2 v-if="store.ready" class="size-6" /><AlertTriangle v-else class="size-6" /></span>
    <div class="min-w-0 flex-1">
      <h2 class="font-bold" :class="store.ready ? '' : '!text-amber-900'">{{ store.ready ? tr('ข้อมูลผ่านการตรวจสอบแล้ว', 'Validation Passed') : tr('ข้อมูลยังไม่พร้อมจัดตาราง', 'Dataset Needs Attention') }}</h2>
      <p class="text-sm text-slate-600">{{ store.ready ? tr('สามารถไปกำหนดเงื่อนไขและเริ่มจัดตารางได้เลย', 'You can proceed to configure rules and generate a timetable.') : tr('นำเข้าไฟล์ให้ครบและแก้รายการที่มีข้อผิดพลาดด้านล่าง', 'Upload all 7 files and fix the blocking errors below.') }}</p>
    </div>
    <RouterLink v-if="store.ready" to="/generate" class="btn">{{ tr('ไปจัดตาราง', 'Go to Generate') }}</RouterLink>
    <RouterLink v-else-if="!store.allFilesReady" to="/upload" class="btn-ghost">{{ tr('กลับไปนำเข้า', 'Back to Upload') }}</RouterLink>
  </div>
  <SavedDatasets />

  <div class="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
    <div class="card !p-4"><p class="text-sm text-slate-500">{{ tr('ไฟล์ที่พร้อม', 'Ready Files') }}</p><p class="text-2xl font-bold text-primary-900">{{ store.summary.filesReady }}/7</p></div>
    <div class="card !p-4"><p class="text-sm text-slate-500">{{ tr('ลงทะเบียน / คาบต่อสัปดาห์', 'Registrations / Weekly Periods') }}</p><p class="text-2xl font-bold text-primary-900">{{ store.summary.registrations }} / {{ store.summary.periods }}</p></div>
    <div class="card !p-4"><p class="text-sm text-slate-500">{{ tr('ข้อผิดพลาด', 'Errors') }}</p><p class="text-2xl font-bold" :class="store.errors.length ? 'text-red-700' : 'text-primary-700'">{{ store.errors.length }}</p></div>
    <div class="card !p-4"><p class="text-sm text-slate-500">{{ tr('คำเตือน', 'Warnings') }}</p><p class="text-2xl font-bold text-amber-700">{{ store.warnings.length }}</p></div>
  </div>

  <section class="card mt-4" aria-live="polite">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="flex items-center gap-2 text-lg font-semibold">
        <CheckCircle2 v-if="store.ready" class="h-5 w-5 text-primary-700" />
        {{ tr('รายการที่พบ', 'Issues Found') }}
      </h2>
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <button
          v-if="fixableShown.length > 1"
          type="button"
          class="btn !min-h-9 !px-3 !py-1.5 text-xs"
          @click="applyAllCorrections"
        >
          <Sparkles class="size-3.5" /> {{ tr(`ให้ระบบแก้ทั้งหมด (${fixableShown.length})`, `Auto-Fix All (${fixableShown.length})`) }}
        </button>
        <div class="flex gap-1">
          <button v-for="f in filterOptions" :key="f[0]" class="rounded-lg px-3 py-1.5" :class="filter === f[0] ? 'bg-primary-700 text-white' : 'bg-slate-100 hover:bg-slate-200'" @click="filter = f[0]">{{ f[1] }}</button>
        </div>
      </div>
    </div>
    <p v-if="!shownIssues.length" class="mt-2 text-primary-700">{{ store.summary.filesReady ? tr('ไม่พบรายการในหมวดนี้', 'No issues in this category') : tr('ยังไม่มีข้อมูล ไปที่หน้านำเข้าข้อมูลก่อน', 'No data yet. Upload files first.') }}</p>
    <ul class="mt-2 max-h-72 space-y-1 overflow-auto">
      <li v-for="(it, n) in shownIssues" :key="n">
        <button class="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left hover:bg-slate-50" @click="goTo(it)">
          <XCircle v-if="it.severity === 'error'" class="mt-1 h-4 w-4 shrink-0 text-red-600" />
          <AlertTriangle v-else class="mt-1 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            <span class="font-semibold">{{ it.file }}</span><span v-if="it.row != null"> · {{ tr('แถว', 'Row') }} {{ it.row + 1 }}</span><span v-if="it.column"> · {{ it.column }}</span>
            <span class="block">{{ it.message }}</span>
            <span class="block text-sm text-slate-500">{{ tr('วิธีแก้:', 'Fix:') }} {{ it.fix }}</span>
          </span>
        </button>
        <div class="ml-8 flex flex-wrap items-center gap-2 pb-2 text-sm">
          <RouterLink v-if="it.row == null" to="/upload" class="btn-ghost">{{ tr('แก้ไฟล์ต้นทาง', 'Fix Source File') }}</RouterLink>
          <button v-else class="btn-ghost" @click="goTo(it)">{{ tr('แก้เอง', 'Edit Manually') }}</button>
          <button v-if="corrections.get(it)" class="btn" @click="applyCorrection(it)">{{ tr('ให้ระบบแก้', 'Auto-Fix') }}</button>
          <span v-else class="text-slate-600">{{ tr('ต้องตรวจข้อมูลต้นทาง', 'Requires manual review') }}</span>
        </div>
      </li>
    </ul>
  </section>

  <section class="card mt-4">
    <div class="mb-4">
      <h2 class="text-lg font-bold">{{ tr('แก้ไขข้อมูลต้นทาง', 'Edit Input Tables') }}</h2>
      <p class="text-sm text-slate-500">{{ tr('เลือกไฟล์และแก้ไขช่องข้อมูล ระบบจะตรวจใหม่ทันที', 'Select a file and edit cells directly. Validation updates immediately.') }}</p>
    </div>
    <div class="flex flex-wrap gap-1" role="tablist">
      <button v-for="k in TYPE_KEYS" :key="k" role="tab" :aria-selected="tab === k" class="rounded-lg px-3 py-1.5 text-sm" :class="tab === k ? 'bg-primary-700 text-white' : 'bg-slate-100 hover:bg-slate-200'" @click="tab = k">
        {{ TYPES[k].file }}
        <span v-if="countBy(k, 'error')" class="ml-1 rounded bg-red-600 px-1.5 text-xs text-white">{{ countBy(k, 'error') }}</span>
      </button>
    </div>

    <div class="mt-3 flex flex-wrap items-center gap-2">
      <input v-model="search" type="search" :placeholder="tr('ค้นหาในตาราง', 'Search rows…')" class="rounded-lg border border-slate-300 px-3 py-2" :aria-label="tr('ค้นหาในตาราง', 'Search rows')" />
      <button class="btn-ghost" :disabled="!store.undoStack.length" @click="store.undo()"><Undo2 class="h-4 w-4" />{{ tr('ย้อนกลับ', 'Undo') }}</button>
      <button class="btn-ghost" :disabled="!table" @click="addRow"><Plus class="h-4 w-4" />{{ tr('เพิ่มแถว', 'Add Row') }}</button>
      <button class="btn-ghost" :disabled="!store.log.length" @click="downloadCsv('CLEANSING_LOG.csv', LOG_COLS, store.log)"><Download class="h-4 w-4" />{{ tr('บันทึกการแก้ไข', 'Cleansing Log') }} ({{ store.log.length }})</button>
      <button class="btn-ghost" :disabled="!store.ready || exporting" @click="exportCleaned"><Download class="h-4 w-4" />{{ exporting ? tr('กำลังบีบอัด…', 'Zipping…') : tr('ดาวน์โหลด CSV ฉบับแก้ไข 7 ไฟล์ (ZIP)', 'Download 7 Cleaned CSVs (ZIP)') }}</button>
    </div>
    <ActionModal v-if="exportError" error @close="exportError = ''">{{ exportError }}</ActionModal>

    <p v-if="!table" class="mt-3 text-amber-700">{{ tr('ยังไม่ได้นำเข้า', 'Not uploaded yet:') }} {{ TYPES[tab].file }}</p>
    <div v-else class="mt-3 overflow-auto rounded-lg border border-slate-200">
      <table class="min-w-full font-table text-sm">
        <thead class="sticky top-0 bg-slate-100">
          <tr>
            <th class="px-2 py-2 text-right text-slate-500">#</th>
            <th v-for="c in table.columns" :key="c" class="px-2 py-2 text-left">{{ c }}</th>
            <th scope="col" class="px-2 py-2 text-center">{{ tr('จัดการ', 'Action') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ row, i } in pageRows" :key="i" class="border-t border-slate-100">
            <td class="px-2 py-1 text-right text-slate-400">{{ i + 1 }}</td>
            <td v-for="c in table.columns" :key="c" class="p-0.5">
              <input :id="`cell-${tab}:${i}:${c}`" :value="row[c]" class="w-full min-w-24 rounded px-2 py-1" :class="cellClass(i, c)" :aria-label="`${c} ${tr('แถว', 'Row')} ${i + 1}`" @change="store.editCell(tab, i, c, $event.target.value.trim())" />
            </td>
            <td class="px-2 text-center">
              <button type="button" :aria-label="`${tr('ลบแถว', 'Delete row')} ${i + 1}`" class="rounded-md p-2 text-red-700 hover:bg-red-50" @click="deleteRow(i)"><Trash2 class="h-4 w-4" /></button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="pages > 1" class="mt-2 flex items-center gap-2 text-sm">
      <button class="btn-ghost !py-1" :disabled="page === 0" @click="page--">{{ tr('ก่อนหน้า', 'Previous') }}</button>
      <span>{{ tr('หน้า', 'Page') }} {{ page + 1 }} / {{ pages }}</span>
      <button class="btn-ghost !py-1" :disabled="page >= pages - 1" @click="page++">{{ tr('ถัดไป', 'Next') }}</button>
    </div>
  </section>

  <div class="action-bar">
    <p class="text-sm text-slate-600">{{ store.ready ? tr('ข้อมูลพร้อมสำหรับการคำนวณ', 'Dataset is ready for scheduling') : tr('ต้องนำเข้าครบ 7 ไฟล์และไม่มีข้อผิดพลาดก่อน', 'Upload all 7 files with zero blocking errors first') }}</p>
    <RouterLink v-if="store.ready" to="/generate" class="btn">{{ tr('ไปจัดตาราง', 'Go to Generate') }}</RouterLink>
    <button v-else class="btn" disabled>{{ tr('ไปจัดตาราง', 'Go to Generate') }}</button>
  </div>
  <ActionModal v-if="store.saveError" error>{{ tr('บันทึกร่างไม่สำเร็จ กรุณาดาวน์โหลดข้อมูลก่อนรีเฟรช', 'Could not save draft locally. Download your data before refreshing.') }}</ActionModal>
  </div>
</template>
