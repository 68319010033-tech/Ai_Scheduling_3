<script setup>
import { computed, ref, useTemplateRef } from 'vue'
import { CheckCircle2, Circle, Download, Eye, Trash2, UploadCloud } from 'lucide-vue-next'
import { useDataset } from '../stores/dataset'
import { scheduleResult } from '../lib/scheduleResult'
import { TYPES, TYPE_KEYS, detectType } from '../lib/schema'
import { downloadCsv, readCsvFile } from '../lib/csv'
import { tr, typeLabel } from '../lib/preferences'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import SampleFilesModal from '../components/SampleFilesModal.vue'

const confirmation = useTemplateRef('confirmation')
const sampleModal = useTemplateRef('sampleModal')
const store = useDataset()
const dragging = ref(false)
const busy = ref(false)
const messages = ref([]) // { ok, text }
const uploadErrors = computed(() => messages.value.filter((message) => !message.ok))

async function handleFiles(fileList) {
  if (busy.value || !fileList.length) return
  busy.value = true
  messages.value = []
  try {
    for (const file of fileList) {
      if (!file.name.toLowerCase().endsWith('.csv')) {
        messages.value.push({ ok: false, text: `${file.name}: ${tr('รองรับเฉพาะไฟล์ .csv', 'Only .csv files are supported')}` })
        continue
      }
      try {
        const parsed = await readCsvFile(file)
        const type = detectType(parsed.columns)
        if (!type) {
          messages.value.push({
            ok: false,
            text: tr(
              `${file.name}: หัวตาราง (${parsed.columns.join(', ') || 'ว่าง'}) ไม่ตรงกับไฟล์ใดในโจทย์ ตรวจชื่อคอลัมน์ในไฟล์ต้นทางแล้วนำเข้าใหม่`,
              `${file.name}: headers (${parsed.columns.join(', ') || 'empty'}) do not match any required table. Check the column names in the source file and import it again.`
            ),
          })
          continue
        }
        store.setTable(type, { columns: parsed.columns, rows: parsed.rows, sourceName: file.name })
        messages.value.push({ ok: true, text: `${file.name} → ${typeLabel(type)} (${parsed.rows.length} ${tr('แถว', 'rows')})` })
        if (parsed.parseErrors.length) {
          messages.value.push({ ok: false, text: `${file.name}: ${tr('พบแถวรูปแบบผิดปกติ', 'Malformed row detected')} — ${parsed.parseErrors[0]}` })
        }
      } catch (e) {
        messages.value.push({ ok: false, text: `${file.name}: ${tr('อ่านไฟล์ไม่สำเร็จ', 'Failed to read file')} (${e.message})` })
      }
    }
  } finally { busy.value = false }
}
function onDrop(e) { dragging.value = false; handleFiles([...e.dataTransfer.files]) }
function onPick(e) { handleFiles([...e.target.files]); e.target.value = '' }
function downloadTable(key) {
  const table = store.tables[key]
  if (table) downloadCsv(TYPES[key].file, table.columns, table.rows)
}
async function windowConfirmClear() {
  if (await confirmation.value.ask(
    tr('ล้างไฟล์ข้อมูลและประวัติการแก้ไขทั้งหมดหรือไม่?', 'Clear all uploaded files and edit history?'),
    tr('ล้างข้อมูล', 'Clear All')
  )) store.clearAll()
}
</script>

<template>
  <ActionModal ref="confirmation" />
  <SampleFilesModal ref="sampleModal" />
  <div class="workspace">
  <WorkflowHeader
    :title="tr('นำเข้าข้อมูล', 'Upload Data')"
    :description="tr('เพิ่มไฟล์ CSV ทั้ง 7 ประเภท ระบบจะตรวจหาประเภทไฟล์จากหัวตารางโดยอัตโนมัติ', 'Import all 7 CSV files. Each file type is detected automatically from its headers.')"
  />
  <section class="card">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div>
      <h2 class="text-lg font-bold">{{ tr('ชุดข้อมูลของคุณ', 'Your Dataset') }}</h2>
      <p class="text-sm text-slate-500">{{ tr('เลือกไฟล์หลายรายการได้พร้อมกัน', 'You can select multiple files at once') }}</p>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="btn-ghost !min-h-9 !px-3 !py-1.5 text-xs" @click="sampleModal?.open('teacher')">
        <Eye class="size-3.5" /> {{ tr('ดูและโหลดไฟล์ตัวอย่าง', 'View Sample Files') }}
      </button>
      <span class="status-chip bg-primary-50 text-primary-700">{{ store.summary.filesReady }} / 7 {{ tr('ไฟล์', 'files') }}</span>
    </div>
  </div>
  <div class="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full bg-primary-600 transition-all" :style="{ width: (store.summary.filesReady / 7 * 100) + '%' }"></div></div>

  <label
    class="mt-5 flex cursor-pointer flex-col items-center gap-3 rounded-2xl border-2 border-dashed p-8 text-center transition-colors focus-within:ring-2 focus-within:ring-primary-600 sm:p-12"
    :class="dragging ? 'border-primary-700 bg-primary-50' : 'border-slate-300 bg-white hover:border-primary-600'"
    @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop"
  >
    <span class="icon-tile !size-16"><UploadCloud class="size-8" /></span>
    <span class="text-lg font-bold text-primary-900">{{ busy ? tr('กำลังอ่านไฟล์…', 'Reading files…') : tr('ลากไฟล์มาวางที่นี่', 'Drop CSV files here') }}</span>
    <span class="text-sm text-slate-500">{{ tr('รองรับไฟล์ .csv ทั้ง 7 ประเภท', 'Supports all 7 required .csv tables') }}</span>
    <span class="btn">{{ busy ? tr('โปรดรอสักครู่', 'Please wait') : tr('เลือกไฟล์จากเครื่อง', 'Choose Files') }}</span>
    <input type="file" accept=".csv" multiple class="sr-only" :disabled="busy" @change="onPick" />
  </label>

  <ActionModal v-if="uploadErrors.length" error @close="messages = messages.filter(m => m.ok)">
    <ul class="max-h-64 space-y-2 overflow-auto"><li v-for="(message, index) in uploadErrors" :key="index">{{ message.text }}</li></ul>
  </ActionModal>
  <ul class="mt-3 space-y-1" aria-live="polite">
    <li v-for="(message, index) in messages.filter(item => item.ok)" :key="index" class="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{{ message.text }}</li>
  </ul>
  </section>

  <div class="mt-6 flex items-center justify-between gap-2">
    <h2 class="text-lg font-bold">{{ tr('รายการไฟล์ที่ต้องใช้', 'Required Input Files') }}</h2>
    <span class="text-xs text-slate-500">{{ tr('ดาวน์โหลดได้เฉพาะไฟล์ที่นำเข้าแล้ว', 'Downloads are available for imported files') }}</span>
  </div>
  <div class="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    <div v-for="k in TYPE_KEYS" :key="k" class="card !p-4">
      <div class="flex items-start justify-between gap-2">
        <div class="flex items-center gap-2 font-semibold">
          <CheckCircle2 v-if="store.tables[k]" class="h-5 w-5 text-primary-700" />
          <Circle v-else class="h-5 w-5 text-slate-300" />
          {{ typeLabel(k) }}
        </div>
        <button v-if="store.tables[k]" type="button" class="rounded p-1 text-slate-500 hover:bg-slate-100" :aria-label="`${tr('ดาวน์โหลด', 'Download')} ${TYPES[k].file}`" :title="tr('ดาวน์โหลดข้อมูล CSV', 'Download CSV data')" @click="downloadTable(k)"><Download class="h-4 w-4" /></button>
      </div>
      <p class="text-sm text-slate-500">{{ TYPES[k].file }}</p>
      <p v-if="store.tables[k]" class="mt-1 flex items-center justify-between text-sm">
        <span class="min-w-0 break-all">{{ store.tables[k].rows.length }} {{ tr('แถว', 'rows') }} · {{ store.tables[k].sourceName }}</span>
        <button class="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700" :aria-label="`${tr('ลบ', 'Remove')} ${TYPES[k].file}`" @click="store.removeTable(k)"><Trash2 class="h-4 w-4" /></button>
      </p>
      <p v-else class="mt-1 text-sm text-amber-700">{{ tr('ยังไม่ได้นำเข้า', 'Not uploaded yet') }}</p>
    </div>
  </div>

  <div class="action-bar">
    <div>
      <p class="font-semibold">{{ store.allFilesReady ? tr('นำเข้าครบแล้ว', 'All 7 files ready') : tr(`เหลืออีก ${7 - store.summary.filesReady} ไฟล์`, `${7 - store.summary.filesReady} file(s) remaining`) }}</p>
      <p class="text-sm text-slate-500">{{ tr('ตรวจสอบความถูกต้องก่อนจัดตาราง', 'Validate data before running the scheduler') }}</p>
    </div>
    <div class="flex flex-wrap gap-2">
      <button class="btn-ghost" :disabled="(!store.summary.filesReady && !scheduleResult?.rows?.length) || busy" @click="windowConfirmClear">{{ tr('ล้างข้อมูลทั้งหมด', 'Clear All') }}</button>
      <RouterLink v-if="store.summary.filesReady && !busy" to="/validate" class="btn">{{ tr('ไปตรวจสอบข้อมูล', 'Continue to Validation') }}</RouterLink>
      <button v-else class="btn" disabled>{{ tr('ไปตรวจสอบข้อมูล', 'Continue to Validation') }}</button>
    </div>
  </div>
  <ActionModal v-if="store.saveError" error>{{ tr('บันทึกร่างลงเครื่องไม่สำเร็จ ข้อมูลจะหายเมื่อรีเฟรชหน้า', 'Could not save draft locally. Unsaved changes may be lost on refresh.') }}</ActionModal>
  </div>
</template>
