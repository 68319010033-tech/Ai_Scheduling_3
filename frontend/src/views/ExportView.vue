<script setup>
import { computed, ref, watch } from 'vue'
import { Download, ExternalLink, FileCheck, FileSpreadsheet, FileText, AlertTriangle, UserCheck } from 'lucide-vue-next'
import TimetablePrint from '../components/TimetablePrint.vue'
import { buildAdvisorList, groupAdvisorInfo, timetableNames, timetableSections } from '../lib/timetableSections'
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
const advisorFilter = ref('')
const includeAdvisorCsv = ref(false)
watch(scheduleResult, (result) => {
  if (!result) {
    rows.value = []
    snapshot.value = null
    serverReport.value = null
    serverTables.value = null
    lockedRules.value = false
    advisorFilter.value = ''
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
      title: rule.code === 'CUSTOM'
        ? (lang.value === 'en' ? (rule.nameEn || rule.nameTh || 'Custom constraints') : (rule.nameTh || rule.nameEn || 'เงื่อนไขเพิ่มเติม'))
        : ruleTitle(rule.code, rule.nameTh),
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

const advisorList = computed(() => buildAdvisorList(tables.value, rows.value))
const activeAdvisor = computed(() => advisorList.value.find((a) => a.advisor_id === advisorFilter.value) ?? null)
const filteredRows = computed(() => {
  if (!activeAdvisor.value) return rows.value
  const allowed = new Set(activeAdvisor.value.group_ids)
  return rows.value.filter((r) => allowed.has(r.group_id))
})
const htmlAdvisorUrl = computed(() => {
  const id = scheduleResult.value?.id
  if (!id) return ''
  const base = `/api/schedules/${encodeURIComponent(id)}/export?format=html&view=advisor`
  return advisorFilter.value ? `${base}&advisorId=${encodeURIComponent(advisorFilter.value)}` : base
})

const pdfNames = computed(() => timetableNames(tables.value))
const pdfSections = computed(() => {
  void lang.value
  return timetableSections(rows.value, pdfNames.value, tables.value)
})

function exportCsv() {
  if (!canDownload.value) return
  const sourceRows = filteredRows.value
  const cols = includeAdvisorCsv.value ? [...COLS, 'advisor_id', 'advisor_name'] : COLS
  const outRows = includeAdvisorCsv.value
    ? sourceRows.map((row) => {
        const adv = groupAdvisorInfo(tables.value, row.group_id, rows.value)
        return {
          ...row,
          advisor_id: row.advisor_id || adv?.advisorId || '',
          advisor_name: row.advisor_name || adv?.advisorName || '',
        }
      })
    : sourceRows
  const filename = advisorFilter.value
    ? `output-${advisorFilter.value}.csv`
    : includeAdvisorCsv.value
      ? 'output-with-advisor.csv'
      : 'output.csv'
  downloadCsv(filename, cols, outRows)
}

const exportingWord = ref(false)
async function exportWord() {
  if (!canExportExcel.value || exportingWord.value) return
  exportingWord.value = true
  error.value = ''
  try {
    const { createWord } = await import('../lib/exportWord')
    const filename = advisorFilter.value ? `timetable-${advisorFilter.value}.docx` : 'timetable.docx'
    downloadBlob(filename, await createWord(rows.value, tables.value, { advisorId: advisorFilter.value }))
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
  try {
    const filename = advisorFilter.value ? `timetable-${advisorFilter.value}.xlsx` : 'timetable.xlsx'
    await downloadWorkbook(rows.value, JSON.parse(JSON.stringify(tables.value)), { advisorId: advisorFilter.value, filename })
  }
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

  <section v-if="canDownload && advisorList.length" class="card mt-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <UserCheck class="size-5 shrink-0 text-primary-700" aria-hidden="true" />
        <label for="export-advisor-filter" class="font-bold">{{ tr('กรองการส่งออกตามครูที่ปรึกษา', 'Filter Exports by Advisor') }}</label>
        <select
          id="export-advisor-filter"
          v-model="advisorFilter"
          class="max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">{{ tr('ทุกกลุ่มเรียน (ไม่กรอง)', 'All class groups (unfiltered)') }}</option>
          <option v-for="adv in advisorList" :key="adv.advisor_id" :value="adv.advisor_id">
            {{ adv.label }} ({{ adv.group_ids.length }} {{ tr('กลุ่ม', 'groups') }})
          </option>
        </select>
        <span v-if="activeAdvisor" class="status-chip bg-primary-50 text-primary-700">
          {{ tr(`เลือก ${activeAdvisor.group_ids.length} กลุ่ม (${filteredRows.length} คาบ)`, `${activeAdvisor.group_ids.length} group(s) · ${filteredRows.length} periods`) }}
        </span>
      </div>
      <a
        v-if="htmlAdvisorUrl"
        :href="htmlAdvisorUrl"
        target="_blank"
        rel="noopener"
        class="btn-ghost !min-h-9 !px-3 !py-1.5 text-xs"
      >
        <ExternalLink class="size-3.5" /> {{ tr('ดูรายงาน HTML แยกตามครูที่ปรึกษา', 'Open HTML Report by Advisor') }}
      </a>
    </div>
  </section>

  <div class="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileCheck class="size-5" /></span>
      <h2 class="mt-3 font-bold">{{ tr('ไฟล์ผลลัพธ์ CSV', 'Result CSV') }}</h2>
      <p class="mb-3 text-sm text-slate-500">{{ tr('output.csv สำหรับส่งผลการจัดตาราง', 'output.csv with exact 5-column submission header') }}</p>
      <label v-if="advisorList.length" class="mb-3 flex cursor-pointer items-center gap-2 text-xs text-slate-600">
        <input v-model="includeAdvisorCsv" type="checkbox" class="size-4 accent-emerald-700" />
        {{ tr('เพิ่มคอลัมน์ครูที่ปรึกษา', 'Include advisor columns') }}
      </label>
      <button class="btn mt-auto" :disabled="!canDownload" @click="exportCsv">
        <Download class="size-4" />
        {{ advisorFilter
          ? tr(`ดาวน์โหลด CSV (${advisorFilter})`, `Download CSV (${advisorFilter})`)
          : includeAdvisorCsv
            ? tr('ดาวน์โหลด CSV (+ครูที่ปรึกษา)', 'Download CSV (+Advisor)')
            : tr('ดาวน์โหลด output.csv', 'Download output.csv') }}
      </button>
    </section>
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileSpreadsheet class="size-5" /></span>
      <h2 class="mt-3 font-bold">{{ tr('ตารางเรียน Excel', 'Excel Workbook') }}</h2>
      <p class="mb-4 text-sm text-slate-500">{{ tr('สมุดงานแยกตามกลุ่มเรียน พร้อมชื่อครูที่ปรึกษา ตาราง และรายวิชา', 'Formatted workbook per class group with advisor info and subject summary') }}</p>
      <button class="btn-ghost mt-auto" :disabled="!canExportExcel || exporting" @click="exportExcel"><Download class="size-4" /> {{ exporting ? tr('กำลังสร้าง Excel…', 'Generating Excel…') : tr('ดาวน์โหลด Excel', 'Download Excel') }}</button>
    </section>
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileText class="size-5" /></span>
      <h2 class="mt-3 font-bold">{{ tr('ตารางเรียน Word', 'Word Document') }}</h2>
      <p class="mb-4 text-sm text-slate-500">{{ tr('เอกสารแก้ไขได้ แยกตามกลุ่มเรียน พร้อมครูที่ปรึกษาและสรุปรายวิชา', 'Editable timetables by class group with advisor info and summaries.') }}</p>
      <button class="btn-ghost mt-auto" :disabled="!canExportExcel || exportingWord" @click="exportWord"><Download class="size-4" /> {{ exportingWord ? tr('กำลังสร้าง Word…', 'Generating Word…') : tr('ดาวน์โหลด Word', 'Download Word') }}</button>
    </section>
    <section class="card flex flex-col items-start">
      <span class="icon-tile"><FileText class="size-5" /></span>
      <h2 class="mt-3 font-bold">{{ tr('ตารางเรียน PDF', 'PDF Document') }}</h2>
      <p class="mb-4 text-sm text-slate-500">{{ tr('เลือกตารางกลุ่มเรียน ครู หรือห้อง แล้วดาวน์โหลดเป็นไฟล์ PDF ขนาด A4 โดยตรง', 'Select class group, teacher, or room timetables and download an A4 PDF directly') }}</p>
      <div class="mt-auto">
        <TimetablePrint :sections="pdfSections" :slots="tables.timeslot ?? []" :subjects="tables.subject ?? []" :names="pdfNames.subject" :teachers="pdfNames.teacher" :tables="tables" :advisors="advisorList" :default-advisor-id="advisorFilter" :disabled="!canDownload || !tables.timeslot?.length" />
      </div>
    </section>
  </div>
  <p v-if="failed.length" class="mt-3 flex items-center gap-2 text-sm text-red-700"><AlertTriangle class="size-4" />{{ tr('แก้รายการที่ไม่ผ่านก่อนส่ง', 'Resolve failed constraints before exporting') }}</p>
  <ActionModal v-if="error" error @close="error = ''">{{ error }}</ActionModal>
  <p v-if="scheduleStorageError" class="mt-2 text-sm text-amber-700" role="status">{{ tr('เบราว์เซอร์เก็บผลตารางไม่ได้ กรุณาส่งออกไฟล์ก่อนรีเฟรช', 'Browser storage is unavailable. Export your files before refreshing.') }}</p>
  </div>
</template>
