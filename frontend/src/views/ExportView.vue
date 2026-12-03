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

const store = useDataset()
const rows = ref([])
const name = ref('')
const on = ref({ A: false, B: false, C: false, D: false, E: false })
const snapshot = ref(null)
const serverReport = ref(null)
const serverTables = ref(null)
const lockedRules = ref(false)
const error = ref('')
const exporting = ref(false)
const choiceCount = computed(() => Object.values(on.value).filter(Boolean).length)
watch(scheduleResult, (result) => {
  if (!result) return
  rows.value = result.rows
  name.value = result.name
  snapshot.value = result.tables ?? null
  serverReport.value = result.validation ?? null
  serverTables.value = result.displayTables ?? null
  lockedRules.value = Boolean(result.id)
  on.value = Object.fromEntries(Object.keys(on.value).map((id) => [id, result.rules?.[id] === true]))
}, { immediate: true })

const tables = computed(() => serverReport.value && serverTables.value ? serverTables.value : snapshot.value ?? inputTables(store))
const ready = computed(() => lockedRules.value ? Boolean(serverReport.value) : Boolean(snapshot.value) || store.ready)
const results = computed(() => {
  if (!rows.value.length || !ready.value) return []
  if (serverReport.value) return (serverReport.value.rules ?? []).map((rule) => ({
    id: rule.code, title: rule.nameTh, state: rule.enabled ? (rule.passed ? 'pass' : 'fail') : 'off',
    count: rule.violations, examples: rule.examples ?? [],
  }))
  return checkSchedule(rows.value, tables.value, on.value)
})
const failed = computed(() => results.value.filter((r) => r.state === 'fail'))
const canDownload = computed(() => results.value.length > 0 && !failed.value.length && choiceCount.value === 2 && serverReport.value?.valid !== false)
const canExportExcel = computed(() => canDownload.value && ['timeslot', 'subject', 'student_group'].every((key) => tables.value[key]?.length))

const pdfNames = computed(() => timetableNames(tables.value))
const pdfSections = computed(() => timetableSections(rows.value, pdfNames.value))

const exportingWord = ref(false)
async function exportWord() {
  if (!canExportExcel.value || exportingWord.value) return
  exportingWord.value = true
  error.value = ''
  try {
    const { createWord } = await import('../lib/exportWord')
    downloadBlob('timetable.docx', await createWord(rows.value, tables.value))
  } catch (cause) {
    error.value = `สร้างไฟล์ Word ไม่สำเร็จ · ${cause.message}`
  } finally {
    exportingWord.value = false
  }
}

async function exportExcel() {
  if (!canExportExcel.value || exporting.value) return
  exporting.value = true
  error.value = ''
  try { await downloadWorkbook(rows.value, JSON.parse(JSON.stringify(tables.value))) }
  catch (e) { error.value = `สร้างไฟล์ Excel ไม่สำเร็จ · ${e.message}` }
  finally { exporting.value = false }
}

</script>

<template>
  <div class="workspace">
  <WorkflowHeader title="ส่งออกผลลัพธ์" description="ตรวจสอบความถูกต้องของตารางกับข้อมูลต้นทางก่อนดาวน์โหลดไฟล์สำหรับส่งงาน" />

  <section v-if="results.length" class="card mt-4" aria-live="polite">
    <div class="flex flex-wrap items-center justify-between gap-2"><h2 class="text-lg font-bold">ผลการตรวจ</h2><span class="status-chip" :class="canDownload ? 'bg-emerald-50 text-primary-700' : 'bg-amber-50 text-amber-800'">{{ canDownload ? 'พร้อมส่งออก' : 'ยังไม่พร้อมส่งออก' }}</span></div>
    <p v-if="name" class="mt-1 text-sm text-slate-600">{{ name }} · {{ rows.length }} คาบ</p>
    <p v-if="choiceCount !== 2" class="mt-2 text-amber-700">เลือกเงื่อนไข 2 ข้อในขั้นตอนจัดตารางก่อนส่งออก</p>
    <ul class="mt-2 space-y-2">
      <li v-for="r in results" :key="r.id" class="rounded-lg border px-3 py-2" :class="r.state === 'fail' ? 'border-red-300 bg-red-50' : r.state === 'pass' ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-slate-50 text-slate-500'">
        <p class="font-semibold">{{ r.id }} · {{ r.title }}
          <span class="ml-2 text-sm font-normal">{{ r.state === 'fail' ? `ไม่ผ่าน ${r.count} รายการ` : r.state === 'pass' ? 'ผ่าน' : 'ไม่ได้เลือก' }}</span>
        </p>
        <ul v-if="r.examples.length" class="mt-1 list-disc pl-5 text-sm text-red-700">
          <li v-for="(e, i) in r.examples" :key="i">{{ e }}</li>
        </ul>
      </li>
    </ul>
  </section>

  <section v-else class="empty-state"><FileCheck class="mx-auto size-10 text-slate-300" /><h2 class="mt-3 text-lg font-bold">ยังไม่มีผลการตรวจ</h2><p class="mt-2 text-sm text-slate-500">{{ rows.length ? 'ตรวจสอบข้อมูลต้นทางและผลการตรวจของตารางนี้' : 'จัดตารางหรือเปิดตารางที่บันทึกไว้ก่อนส่งออก' }}</p><RouterLink v-if="!rows.length" to="/timetable" class="btn mt-4">ไปหน้าตารางเรียน</RouterLink></section>
  <div class="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
    <section class="card flex flex-col items-start"><span class="icon-tile"><FileCheck class="size-5" /></span><h2 class="mt-3 font-bold">ไฟล์ผลลัพธ์ CSV</h2><p class="mb-4 text-sm text-slate-500">output.csv สำหรับส่งผลการจัดตาราง</p><button class="btn mt-auto" :disabled="!canDownload" @click="downloadCsv('output.csv', COLS, rows)"><Download class="size-4" /> ดาวน์โหลด output.csv</button></section>
    <section class="card flex flex-col items-start"><span class="icon-tile"><FileSpreadsheet class="size-5" /></span><h2 class="mt-3 font-bold">ตารางเรียน Excel</h2><p class="mb-4 text-sm text-slate-500">สมุดงานแยกตามกลุ่มเรียน พร้อมตารางและรายวิชา</p><button class="btn-ghost mt-auto" :disabled="!canExportExcel || exporting" @click="exportExcel"><Download class="size-4" /> {{ exporting ? 'กำลังสร้าง Excel…' : 'ดาวน์โหลด Excel' }}</button></section>
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileText class="size-5" /></span>
      <h2 class="mt-3 font-bold">ตารางเรียน Word</h2>
      <p class="mb-4 text-sm text-slate-500">เอกสารแก้ไขได้ แยกตามกลุ่มเรียน พร้อมสรุปรายวิชา</p>
      <button class="btn-ghost mt-auto" :disabled="!canExportExcel || exportingWord" @click="exportWord"><Download class="size-4" />{{ exportingWord ? 'กำลังสร้าง Word…' : 'ดาวน์โหลด Word' }}</button>
    </section>
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileText class="size-5" /></span>
      <h2 class="mt-3 font-bold">ตารางเรียน PDF</h2>
      <p class="mb-4 text-sm text-slate-500">เลือกตารางกลุ่มเรียน ครู หรือห้อง แล้วบันทึกเป็น PDF ขนาด A4</p>
      <div class="mt-auto">
        <TimetablePrint :sections="pdfSections" :names="pdfNames.subject" :teachers="pdfNames.teacher" :slots="tables.timeslot ?? []" :subjects="tables.subject ?? []" :disabled="!canDownload || !tables.timeslot?.length" />
      </div>
    </section>
  </div>
  <p v-if="failed.length" class="mt-3 flex items-center gap-2 text-sm text-red-700"><AlertTriangle class="size-4" />แก้รายการที่ไม่ผ่านก่อนส่ง</p>
  <ActionModal v-if="error" error>{{ error }}</ActionModal>
  <p v-if="scheduleStorageError" class="mt-2 text-sm text-amber-700" role="status">เบราว์เซอร์เก็บผลตารางไม่ได้ กรุณาส่งออกไฟล์ก่อนรีเฟรช</p>
  </div>
</template>
