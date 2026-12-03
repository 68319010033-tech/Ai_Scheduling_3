<script setup>
import { ref } from 'vue'
import { CheckCircle2, Circle, Download, Trash2, UploadCloud } from 'lucide-vue-next'
import { useDataset } from '../stores/dataset'
import { TYPES, TYPE_KEYS, detectType } from '../lib/schema'
import { downloadCsv, readCsvFile } from '../lib/csv'

const store = useDataset()
const dragging = ref(false)
const messages = ref([]) // { ok, text }

async function handleFiles(fileList) {
  messages.value = []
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
}
function onDrop(e) { dragging.value = false; handleFiles([...e.dataTransfer.files]) }
function onPick(e) { handleFiles([...e.target.files]); e.target.value = '' }
const template = (k) => downloadCsv(TYPES[k].file, TYPES[k].columns, [])
</script>

<template>
  <h1 class="text-2xl font-bold">นำเข้าข้อมูล</h1>
  <p class="text-slate-600">เลือกหรือลากไฟล์ CSV ทั้ง 7 ไฟล์ ระบบจะดูชนิดไฟล์จากหัวตารางให้เอง</p>

  <label
    class="mt-4 flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed p-8 text-center transition-colors"
    :class="dragging ? 'border-primary-700 bg-primary-50' : 'border-slate-300 bg-white hover:border-primary-600'"
    @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop"
  >
    <UploadCloud class="h-8 w-8 text-primary-700" />
    <span class="font-semibold">ลากไฟล์มาวางที่นี่ หรือกดเพื่อเลือกไฟล์</span>
    <span class="text-sm text-slate-500">เลือกได้หลายไฟล์พร้อมกัน</span>
    <input type="file" accept=".csv" multiple class="sr-only" @change="onPick" />
  </label>

  <ul v-if="messages.length" class="mt-3 space-y-1" aria-live="polite">
    <li v-for="(m, i) in messages" :key="i" class="rounded-lg px-3 py-2 text-sm" :class="m.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'" :role="m.ok ? undefined : 'alert'">{{ m.text }}</li>
  </ul>

  <div class="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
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
        <span>{{ store.tables[k].rows.length }} แถว · {{ store.tables[k].sourceName }}</span>
        <button class="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700" :aria-label="`ลบ ${TYPES[k].file}`" @click="store.removeTable(k)"><Trash2 class="h-4 w-4" /></button>
      </p>
      <p v-else class="mt-1 text-sm text-amber-700">ยังไม่ได้นำเข้า</p>
    </div>
  </div>

  <div class="mt-6 flex flex-wrap gap-3">
    <RouterLink to="/validate" class="btn" :class="{ 'pointer-events-none opacity-40': !store.summary.filesReady }">ไปตรวจสอบข้อมูล</RouterLink>
    <button class="btn-ghost" :disabled="!store.summary.filesReady" @click="store.clearAll()">ล้างข้อมูลทั้งหมด</button>
  </div>
  <p v-if="store.saveError" class="mt-2 text-sm text-amber-700" role="alert">บันทึกร่างลงเครื่องไม่สำเร็จ ข้อมูลจะหายเมื่อรีเฟรชหน้า</p>
</template>
