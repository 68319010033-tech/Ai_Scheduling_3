<script setup>
import { useTemplateRef } from 'vue'
const confirmation = useTemplateRef('confirmation')
import { computed, ref } from 'vue'
import { CheckCircle2, Circle, Download, Trash2, UploadCloud } from 'lucide-vue-next'
import { useDataset } from '../stores/dataset'
import { TYPES, TYPE_KEYS, detectType } from '../lib/schema'
import { downloadCsv, readCsvFile } from '../lib/csv'
import WorkflowHeader from '../components/WorkflowHeader.vue'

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
      messages.value.push({ ok: false, text: `${file.name}: รองรับเฉพาะไฟล์ .csv` })
      continue
    }
    try {
      const parsed = await readCsvFile(file)
      const type = detectType(parsed.columns)
      if (!type) {
        messages.value.push({ ok: false, text: `${file.name}: หัวตาราง (${parsed.columns.join(', ') || 'ว่าง'}) ไม่ตรงกับไฟล์ใดในโจทย์ ตรวจหัวตารางหรือดาวน์โหลดแม่แบบเทียบ` })
        continue
      }
      store.setTable(type, { columns: parsed.columns, rows: parsed.rows, sourceName: file.name })
      messages.value.push({ ok: true, text: `${file.name} → ${TYPES[type].label} (${parsed.rows.length} แถว)` })
      if (parsed.parseErrors.length) messages.value.push({ ok: false, text: `${file.name}: พบแถวรูปแบบผิดปกติ — ${parsed.parseErrors[0]}` })
    } catch (e) {
      messages.value.push({ ok: false, text: `${file.name}: อ่านไฟล์ไม่สำเร็จ (${e.message})` })
    }
  }
  } finally { busy.value = false }
}
function onDrop(e) { dragging.value = false; handleFiles([...e.dataTransfer.files]) }
function onPick(e) { handleFiles([...e.target.files]); e.target.value = '' }
const template = (k) => downloadCsv(TYPES[k].file, TYPES[k].columns, [])
async function windowConfirmClear() {
  if (await confirmation.value.ask('ล้างไฟล์ข้อมูลและประวัติการแก้ไขทั้งหมดหรือไม่?', 'ล้างข้อมูล')) store.clearAll()
}
</script>

<template>
  <ActionModal ref="confirmation" />
  <div class="workspace">
  <WorkflowHeader title="นำเข้าข้อมูล" description="เพิ่มไฟล์ CSV ทั้ง 7 ประเภท ระบบจะตรวจหาประเภทไฟล์จากหัวตารางโดยอัตโนมัติ" />
  <section class="card">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div><h2 class="text-lg font-bold">ชุดข้อมูลของคุณ</h2><p class="text-sm text-slate-500">เลือกไฟล์หลายรายการได้พร้อมกัน</p></div>
    <span class="status-chip bg-primary-50 text-primary-700">{{ store.summary.filesReady }} / 7 ไฟล์</span>
  </div>
  <div class="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full bg-primary-600 transition-all" :style="{ width: (store.summary.filesReady / 7 * 100) + '%' }"></div></div>

  <label
    class="mt-5 flex cursor-pointer flex-col items-center gap-3 rounded-2xl border-2 border-dashed p-8 text-center transition-colors focus-within:ring-2 focus-within:ring-primary-600 sm:p-12"
    :class="dragging ? 'border-primary-700 bg-primary-50' : 'border-slate-300 bg-white hover:border-primary-600'"
    @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop"
  >
    <span class="icon-tile !size-16"><UploadCloud class="size-8" /></span>
    <span class="text-lg font-bold text-primary-900">{{ busy ? 'กำลังอ่านไฟล์…' : 'ลากไฟล์มาวางที่นี่' }}</span>
    <span class="text-sm text-slate-500">รองรับไฟล์ .csv ทั้ง 7 ประเภท</span>
    <span class="btn">{{ busy ? 'โปรดรอสักครู่' : 'เลือกไฟล์จากเครื่อง' }}</span>
    <input type="file" accept=".csv" multiple class="sr-only" :disabled="busy" @change="onPick" />
  </label>

  <ActionModal v-if="uploadErrors.length" error>
    <ul class="max-h-64 space-y-2 overflow-auto"><li v-for="(message, index) in uploadErrors" :key="index">{{ message.text }}</li></ul>
  </ActionModal>
  <ul class="mt-3 space-y-1" aria-live="polite">
    <li v-for="(message, index) in messages.filter(item => item.ok)" :key="index" class="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{{ message.text }}</li>
  </ul>
  </section>

  <div class="mt-6 flex items-center justify-between gap-2"><h2 class="text-lg font-bold">รายการไฟล์ที่ต้องใช้</h2><span class="text-xs text-slate-500">ดาวน์โหลดแม่แบบได้ทุกประเภท</span></div>
  <div class="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    <div v-for="k in TYPE_KEYS" :key="k" class="card !p-4">
      <div class="flex items-start justify-between gap-2">
        <div class="flex items-center gap-2 font-semibold">
          <CheckCircle2 v-if="store.tables[k]" class="h-5 w-5 text-primary-700" />
          <Circle v-else class="h-5 w-5 text-slate-300" />
          {{ TYPES[k].label }}
        </div>
        <button class="rounded p-1 text-slate-500 hover:bg-slate-100" :aria-label="`ดาวน์โหลดแม่แบบ ${TYPES[k].file}`" title="ดาวน์โหลดแม่แบบ (หัวตารางเปล่า)" @click="template(k)"><Download class="h-4 w-4" /></button>
      </div>
      <p class="text-sm text-slate-500">{{ TYPES[k].file }}</p>
      <p v-if="store.tables[k]" class="mt-1 flex items-center justify-between text-sm">
        <span class="min-w-0 break-all">{{ store.tables[k].rows.length }} แถว · {{ store.tables[k].sourceName }}</span>
        <button class="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700" :aria-label="`ลบ ${TYPES[k].file}`" @click="store.removeTable(k)"><Trash2 class="h-4 w-4" /></button>
      </p>
      <p v-else class="mt-1 text-sm text-amber-700">ยังไม่ได้นำเข้า</p>
    </div>
  </div>

  <div class="action-bar">
    <div><p class="font-semibold">{{ store.allFilesReady ? 'นำเข้าครบแล้ว' : 'เหลืออีก ' + (7 - store.summary.filesReady) + ' ไฟล์' }}</p><p class="text-sm text-slate-500">ตรวจสอบความถูกต้องก่อนจัดตาราง</p></div>
    <div class="flex flex-wrap gap-2">
      <button class="btn-ghost" :disabled="!store.summary.filesReady || busy" @click="windowConfirmClear">ล้างข้อมูลทั้งหมด</button>
      <RouterLink v-if="store.summary.filesReady && !busy" to="/validate" class="btn">ไปตรวจสอบข้อมูล</RouterLink>
      <button v-else class="btn" disabled>ไปตรวจสอบข้อมูล</button>
    </div>
  </div>
  <ActionModal v-if="store.saveError" error>บันทึกร่างลงเครื่องไม่สำเร็จ ข้อมูลจะหายเมื่อรีเฟรชหน้า</ActionModal>
  </div>
</template>
