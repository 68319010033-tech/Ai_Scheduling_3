<script setup>
import { computed, ref, watch } from 'vue'
import { Download, FileCheck, FileSpreadsheet, FileText, AlertTriangle } from 'lucide-vue-next'
import TimetablePrint from '../components/TimetablePrint.vue'
import { timetableNames, timetableSections } from '../lib/timetableSections'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { useDataset } from '../stores/dataset'
import { downloadBlob, downloadCsv } from '../lib/csv'
import { COLS, checkSchedule } from '../lib/checkSchedule'
import { inputTables, saveScheduleResult, scheduleResult, scheduleStorageError } from '../lib/scheduleResult'
import { downloadWorkbook } from '../lib/exportWorkbook'
import { lang, ruleTitle, tr } from '../lib/preferences'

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
const canDownload = computed(() => results.value.length > 0 && !failed.value.length && choiceCount.value === 2 && serverReport.value?.valid !== false)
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

function chooseRule(id, enabled) {
  on.value[id] = enabled
  const result = scheduleResult.value
  if (result && !lockedRules.value) {
    saveScheduleResult({ ...result, rules: { ...on.value } })
  }
}
</script>

<template>
  <div class="workspace">
  <WorkflowHeader
    :title="tr('ส่งออกผลลัพธ์', 'Export Results')"
    :description="tr('ตรวจสอบความถูกต้องของตารางกับข้อมูลต้นทางก่อนดาวน์โหลดไฟล์สำหรับส่งงาน', 'Verify the timetable against source rules before downloading submission files.')"
  />

  <section v-if="rows.length" class="card mt-4">
    <div class="flex items-center justify-between gap-2">
      <h2 class="text-lg font-bold">{{ tr('เงื่อนไขพิเศษที่จับสลาก', 'Selected Special Conditions') }}</h2>
      <span class="status-chip bg-primary-50 text-primary-700">{{ choiceCount }}/2 {{ tr('ข้อ', 'selected') }}</span>
    </div>
    <div class="mt-1 flex flex-wrap gap-4">
      <label v-for="id in ['A', 'B', 'C', 'D', 'E']" :key="id" class="flex items-center gap-2 rounded-xl border px-4 py-2" :class="on[id] ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200'"><input :checked="on[id]" type="checkbox" :disabled="lockedRules" class="h-4 w-4 accent-emerald-700" @change="chooseRule(id, $event.target.checked)" />{{ id }}</label>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-3">
      <span v-if="name" class="text-sm text-slate-600">{{ name }} · {{ rows.length }} {{ tr('แถว', 'rows') }}</span>
    </div>
    <p v-if="!ready" class="mt-2 text-amber-700">{{ lockedRules ? tr('เซิร์ฟเวอร์ยังไม่ได้ส่งผลการตรวจตาราง', 'Server validation report is unavailable for this schedule') : tr('ต้องนำเข้าข้อมูลต้นทางครบ 7 ไฟล์และแก้ข้อผิดพลาดก่อน', 'Upload all 7 input files with zero errors first') }}</p>
    <p v-if="choiceCount !== 2" class="mt-2 text-amber-700">{{ lockedRules ? tr('ตารางนี้จัดด้วยเงื่อนไขพิเศษไม่ครบ 2 ข้อตามโจทย์', 'This schedule was not generated with 2 special conditions') : tr('เลือกเงื่อนไขตามที่กรรมการจับสลาก 2 ข้อก่อนส่งออก', 'Select the 2 competition conditions before exporting') }}</p>
  </section>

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
    <h2 class="mt-3 text-lg font-bold">{{ tr('ยังไม่มีผลการตรวจ', 'No Validation Result Yet') }}</h2>
    <p class="mt-2 text-sm text-slate-500">{{ rows.length ? tr('ตรวจความพร้อมของข้อมูลต้นทางด้านบน', 'Check dataset readiness above') : tr('จัดตารางหรือเปิดตารางที่บันทึกไว้ก่อนส่งออก', 'Generate or open a saved timetable before exporting.') }}</p>
    <RouterLink v-if="!rows.length" to="/timetable" class="btn mt-4">{{ tr('ไปหน้าตารางเรียน', 'Go to Timetable') }}</RouterLink>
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
      <h2 class="mt-3 font-bold">{{ tr('ตารางเรียน PDF', 'PDF Print Sheets') }}</h2>
      <p class="mb-4 text-sm text-slate-500">{{ tr('เลือกตารางกลุ่มเรียน ครู หรือห้อง แล้วบันทึกเป็น PDF ขนาด A4', 'Select class group, teacher, or room timetables to save as A4 PDF') }}</p>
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
