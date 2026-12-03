<script setup>
import { computed, ref, watch } from 'vue'
import { Download, FileCheck, FileSpreadsheet, FileText, AlertTriangle } from 'lucide-vue-next'
import TimetablePrint from '../components/TimetablePrint.vue'
import { timetableNames, timetableSections } from '../lib/timetableSections'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { useDataset } from '../stores/dataset'
import { downloadBlob, downloadCsv } from '../lib/csv'
import { COLS, checkSchedule } from '../lib/checkSchedule'
import { inputTables, scheduleResult, scheduleStorageError } from '../lib/scheduleResult'
import { downloadWorkbook } from '../lib/exportWorkbook'
import { lang, ruleTitle, tr } from '../lib/preferences'

const store = useDataset()
const rows = ref([])
const on = ref({ A: false, B: false, C: false, D: false, E: false })
const snapshot = ref(null)
const serverReport = ref(null)
const serverTables = ref(null)
const lockedRules = ref(false)
const error = ref('')
const exporting = ref(false)
watch(scheduleResult, (result) => {
  if (!result) {
    rows.value = []
    snapshot.value = null
    serverReport.value = null
    serverTables.value = null
    lockedRules.value = false
    on.value = { A: false, B: false, C: false, D: false, E: false }
    return
  }
  rows.value = result.rows
  snapshot.value = result.tables ?? null
  serverReport.value = result.validation ?? null
  serverTables.value = result.displayTables ?? null
  lockedRules.value = Boolean(result.id)
  on.value = Object.fromEntries(Object.keys(on.value).map((id) => [id, result.rules?.[id] === true]))
}, { immediate: true })

const tables = computed(() => serverReport.value && serverTables.value ? serverTables.value : snapshot.value ?? inputTables(store))
const ready = computed(() => lockedRules.value ? Boolean(serverReport.value) : Boolean(snapshot.value) || store.ready)
const results = computed(() => {
  void lang.value // reactive trigger on language switch
  if (!rows.value.length || !ready.value) return []
  if (serverReport.value) {
    return (serverReport.value.rules ?? []).map((rule) => ({
      id: rule.code,
      title: ruleTitle(rule.code, rule.nameTh),
      state: rule.enabled ? (rule.passed ? 'pass' : 'fail') : 'off',
      count: rule.violations,
      examples: rule.examples ?? [],
    }))
  }
  return checkSchedule(rows.value, tables.value, on.value).map((rule) => ({
    ...rule,
    title: ruleTitle(rule.id, rule.title),
  }))
})
const failed = computed(() => results.value.filter((r) => r.state === 'fail'))
const canDownload = computed(() => results.value.length > 0 && !failed.value.length && serverReport.value?.valid !== false)
const canExportExcel = computed(() => canDownload.value && ['timeslot', 'subject', 'student_group'].every((key) => tables.value[key]?.length))

const pdfNames = computed(() => timetableNames(tables.value))
const pdfSections = computed(() => {
  void lang.value
  return timetableSections(rows.value, pdfNames.value)
})

const exportingWord = ref(false)
async function exportWord() {
  if (!canExportExcel.value || exportingWord.value) return
  exportingWord.value = true
  error.value = ''
  try {
    const { createWord } = await import('../lib/exportWord')
    downloadBlob('timetable.docx', await createWord(rows.value, tables.value))
  } catch (cause) {
    error.value = `${tr('สร้างไฟล์ Word ไม่สำเร็จ', 'Failed to create Word document')} · ${cause.message}`
  } finally {
    exportingWord.value = false
  }
}

async function exportExcel() {
  if (!canExportExcel.value || exporting.value) return
  exporting.value = true
  error.value = ''
  try { await downloadWorkbook(rows.value, JSON.parse(JSON.stringify(tables.value))) }
  catch (e) { error.value = `${tr('สร้างไฟล์ Excel ไม่สำเร็จ', 'Failed to build Excel workbook')} · ${e.message}` }
  finally { exporting.value = false }
}

</script>

<template>
  <div class="workspace">
  <WorkflowHeader
    :title="tr('ส่งออกผลลัพธ์', 'Export Results')"
    :description="tr('ตรวจสอบความถูกต้องของตารางกับข้อมูลต้นทางก่อนดาวน์โหลดไฟล์สำหรับส่งงาน', 'Verify the timetable against source rules before downloading submission files.')"
  />

  <section v-if="results.length" class="card mt-4" aria-live="polite">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-lg font-bold">{{ tr('ผลการตรวจ', 'Validation Report') }}</h2>
      <span class="status-chip" :class="canDownload ? 'bg-emerald-50 text-primary-700' : 'bg-amber-50 text-amber-800'">{{ canDownload ? tr('พร้อมส่งออก', 'Ready to Export') : tr('ยังไม่พร้อมส่งออก', 'Not Ready') }}</span>
    </div>
    <ul class="mt-2 space-y-2">
      <li v-for="r in results" :key="r.id" class="rounded-lg border px-3 py-2" :class="r.state === 'fail' ? 'border-red-300 bg-red-50' : r.state === 'pass' ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-slate-50 text-slate-500'">
        <p class="font-semibold">{{ r.id }} · {{ r.title }}
          <span class="ml-2 text-sm font-normal">
            {{ r.state === 'fail'
              ? tr(`ไม่ผ่าน ${r.count} รายการ`, `Failed (${r.count})`)
              : r.state === 'pass'
                ? tr('ผ่าน', 'Passed')
                : tr('ไม่ได้เลือก', 'Not enabled') }}
          </span>
        </p>
        <ul v-if="r.examples.length" class="mt-1 list-disc pl-5 text-sm text-red-700">
          <li v-for="(e, i) in r.examples" :key="i">{{ e }}</li>
        </ul>
      </li>
    </ul>
  </section>

  <section v-else class="empty-state">
    <FileCheck class="mx-auto size-10 text-slate-300" />
    <h2 class="mt-3 text-lg font-bold">{{ !rows.length && !store.allFilesReady ? tr('กรุณาอัปโหลดไฟล์ข้อมูลก่อน', 'Upload Input Files First') : !rows.length && !store.ready ? tr('กรุณาตรวจสอบข้อมูลก่อนจัดตาราง', 'Validate Dataset First') : tr('ยังไม่มีผลการตรวจ', 'No Validation Result Yet') }}</h2>
    <p class="mt-2 text-sm text-slate-500">
      {{ rows.length
        ? tr('ตรวจความพร้อมของชุดข้อมูลและผลการตรวจตาราง', 'Check the dataset and schedule validation report')
        : !store.allFilesReady
          ? tr(`นำเข้าแล้ว ${store.summary.filesReady}/7 ไฟล์ กรุณาอัปโหลดไฟล์ CSV ให้ครบและจัดตารางก่อน หรือเปิดตารางที่บันทึกไว้`, `${store.summary.filesReady}/7 files uploaded. Upload all 7 CSV files and generate a timetable, or open a saved schedule.`)
          : !store.ready
            ? tr(`พบข้อผิดพลาด ${store.errors.length} รายการ กรุณาแก้ไขก่อนจัดตาราง`, `${store.errors.length} error(s) found. Resolve them before generating.`)
            : tr('จัดตารางหรือเปิดตารางที่บันทึกไว้ก่อนส่งออก', 'Generate or open a saved timetable before exporting.') }}
    </p>
    <div v-if="!rows.length" class="mt-4 flex flex-wrap justify-center gap-2">
      <RouterLink :to="!store.allFilesReady ? '/upload' : !store.ready ? '/validate' : '/generate'" class="btn">
        {{ !store.allFilesReady ? tr('ไปอัปโหลดไฟล์', 'Go to Upload') : !store.ready ? tr('ไปตรวจสอบข้อมูล', 'Go to Validation') : tr('ไปจัดตาราง', 'Go to Generate') }}
      </RouterLink>
      <RouterLink to="/timetable" class="btn-ghost">{{ tr('เปิดตารางที่บันทึกไว้', 'Open Saved Timetable') }}</RouterLink>
    </div>
  </section>

  <div class="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileCheck class="size-5" /></span>
      <h2 class="mt-3 font-bold">{{ tr('ไฟล์ผลลัพธ์ CSV', 'Result CSV') }}</h2>
      <p class="mb-4 text-sm text-slate-500">{{ tr('output.csv สำหรับส่งผลการจัดตาราง', 'output.csv with exact 5-column submission header') }}</p>
      <button class="btn mt-auto" :disabled="!canDownload" @click="downloadCsv('output.csv', COLS, rows)"><Download class="size-4" /> {{ tr('ดาวน์โหลด output.csv', 'Download output.csv') }}</button>
    </section>
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileSpreadsheet class="size-5" /></span>
      <h2 class="mt-3 font-bold">{{ tr('ตารางเรียน Excel', 'Excel Workbook') }}</h2>
      <p class="mb-4 text-sm text-slate-500">{{ tr('สมุดงานแยกตามกลุ่มเรียน พร้อมตารางและรายวิชา', 'Formatted workbook with one sheet per class group and subject summary') }}</p>
      <button class="btn-ghost mt-auto" :disabled="!canExportExcel || exporting" @click="exportExcel"><Download class="size-4" /> {{ exporting ? tr('กำลังสร้าง Excel…', 'Generating Excel…') : tr('ดาวน์โหลด Excel', 'Download Excel') }}</button>
    </section>
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileText class="size-5" /></span>
      <h2 class="mt-3 font-bold">{{ tr('ตารางเรียน Word', 'Word Document') }}</h2>
      <p class="mb-4 text-sm text-slate-500">{{ tr('เอกสารแก้ไขได้ แยกตามกลุ่มเรียน พร้อมสรุปรายวิชา', 'Editable timetables by class group with subject summaries.') }}</p>
      <button class="btn-ghost mt-auto" :disabled="!canExportExcel || exportingWord" @click="exportWord"><Download class="size-4" /> {{ exportingWord ? tr('กำลังสร้าง Word…', 'Generating Word…') : tr('ดาวน์โหลด Word', 'Download Word') }}</button>
    </section>
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileText class="size-5" /></span>
      <h2 class="mt-3 font-bold">{{ tr('ตารางเรียน PDF', 'PDF Document') }}</h2>
      <p class="mb-4 text-sm text-slate-500">{{ tr('เลือกตารางกลุ่มเรียน ครู หรือห้อง แล้วดาวน์โหลดเป็นไฟล์ PDF ขนาด A4 โดยตรง', 'Select class group, teacher, or room timetables and download an A4 PDF directly') }}</p>
      <div class="mt-auto">
        <TimetablePrint :sections="pdfSections" :slots="tables.timeslot ?? []" :subjects="tables.subject ?? []" :names="pdfNames.subject" :teachers="pdfNames.teacher" :disabled="!canDownload || !tables.timeslot?.length" />
      </div>
    </section>
  </div>
  <p v-if="failed.length" class="mt-3 flex items-center gap-2 text-sm text-red-700"><AlertTriangle class="size-4" />{{ tr('แก้รายการที่ไม่ผ่านก่อนส่ง', 'Resolve failed constraints before exporting') }}</p>
  <ActionModal v-if="error" error @close="error = ''">{{ error }}</ActionModal>
  <p v-if="scheduleStorageError" class="mt-2 text-sm text-amber-700" role="status">{{ tr('เบราว์เซอร์เก็บผลตารางไม่ได้ กรุณาส่งออกไฟล์ก่อนรีเฟรช', 'Browser storage is unavailable. Export your files before refreshing.') }}</p>
  </div>
</template>
