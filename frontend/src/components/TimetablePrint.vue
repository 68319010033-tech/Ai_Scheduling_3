<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import TimetableGrid from './TimetableGrid.vue'

const props = defineProps({ sections: Array, slots: Array, subjects: Array, names: Object, teachers: Object, activeKey: String, disabled: Boolean })
const dialog = ref(null)
const checked = ref([])
const layout = ref('landscape')
const printable = ref(false)
const busy = ref(false)
const error = ref('')
const chosen = computed(() => props.sections.flatMap((section) =>
  section.entries.filter((entry) => checked.value.includes(entry.key))
))
const pages = computed(() => Math.ceil(chosen.value.length / (layout.value === 'portrait' ? 2 : 1)))
const subjectMap = computed(() => new Map(props.subjects.map((subject) => [subject.subject_id, subject])))

function open() {
  checked.value = props.activeKey ? [props.activeKey] : props.sections.find((section) => section.mode === 'group')?.entries.filter((entry) => entry.rows.length).map((entry) => entry.key) ?? []
  error.value = ''
  dialog.value.showModal()
}
function toggleSection(entries, enabled) {
  const keys = new Set(entries.map((entry) => entry.key))
  checked.value = enabled ? [...new Set([...checked.value, ...keys])] : checked.value.filter((key) => !keys.has(key))
}
function legend(rows) {
  return [...new Set(rows.map((row) => row.subject_id))].sort().map((id) => subjectMap.value.get(id)).filter(Boolean)
}
function finishPrint() {
  printable.value = false
  busy.value = false
}
onBeforeUnmount(() => window.removeEventListener('afterprint', finishPrint))
async function print() {
  if (!chosen.value.length || busy.value) return
  busy.value = true
  error.value = ''
  printable.value = true
  try {
    await nextTick()
    await document.fonts?.ready
    window.addEventListener('afterprint', finishPrint, { once: true })
    window.print()
  } catch (cause) {
    window.removeEventListener('afterprint', finishPrint)
    finishPrint()
    error.value = `เปิดตัวอย่างพิมพ์ไม่ได้ · ${cause.message}`
  }
}
</script>

<template>
  <button type="button" class="btn-ghost" :disabled="disabled" @click="open">ส่งออก PDF</button>
  <dialog ref="dialog" aria-labelledby="pdf-title" class="m-auto max-h-[85vh] w-[min(42rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/40">
    <form method="dialog" class="flex items-start justify-between gap-4">
      <h2 id="pdf-title" class="text-xl font-semibold">เลือกตารางสำหรับ PDF</h2>
      <button class="btn-ghost !px-3 !py-1">ปิด</button>
    </form>
    <label class="mt-4 block text-sm font-semibold" for="pdf-layout">รูปแบบกระดาษ A4</label>
    <select id="pdf-layout" v-model="layout" class="mt-1 max-w-full rounded-lg border border-slate-300 px-3 py-2" :disabled="busy">
      <option value="landscape">แนวนอน · 1 ตารางต่อหน้า</option>
      <option value="portrait">แนวตั้ง · 2 ตารางต่อหน้า</option>
    </select>
    <fieldset v-for="section in sections" :key="section.mode" class="mt-4 border-t border-slate-200 pt-2" :disabled="busy">
      <legend class="pr-2 font-semibold">{{ section.label }} ({{ section.entries.length }})</legend>
      <div class="mb-2 flex gap-3 text-sm">
        <button type="button" class="font-semibold text-primary-700 underline" @click="toggleSection(section.entries, true)">เลือกทั้งหมด</button>
        <button type="button" class="font-semibold text-primary-700 underline" @click="toggleSection(section.entries, false)">ล้าง</button>
      </div>
      <div class="grid max-h-36 gap-1 overflow-y-auto px-1 sm:grid-cols-2">
        <label v-for="entry in section.entries" :key="entry.key" class="flex items-start gap-2 rounded px-1 py-1 text-sm hover:bg-slate-50">
          <input v-model="checked" type="checkbox" :value="entry.key" class="mt-1 accent-emerald-700" />
          <span>{{ entry.title }}</span>
        </label>
      </div>
    </fieldset>
    <p class="mt-4 text-sm text-slate-600" aria-live="polite">{{ chosen.length }} ตาราง · ประมาณ {{ pages }} หน้า</p>
    <p class="mt-1 text-sm text-slate-600">เลือก “บันทึกเป็น PDF” ในหน้าต่างพิมพ์</p>
    <p v-if="error" role="alert" class="mt-2 text-sm text-red-700">{{ error }}</p>
    <button type="button" class="btn mt-3" :disabled="!chosen.length || busy" @click="print">เปิดตัวอย่างพิมพ์</button>
  </dialog>

  <Teleport to="body">
    <div v-if="printable" class="timetable-print" :class="`print-${layout}`">
      <article v-for="entry in chosen" :key="entry.key">
        <h1>{{ entry.label }} · {{ entry.title }}</h1>
        <TimetableGrid :rows="entry.rows" :slots="slots" :mode="entry.mode" :names="names" :teachers="teachers" formal />
        <ul class="print-legend">
          <li v-for="subject in legend(entry.rows)" :key="subject.subject_id"><strong>{{ subject.subject_id }}</strong> {{ subject.subject_name }}</li>
        </ul>
      </article>
    </div>
  </Teleport>
</template>

<style>
.timetable-print { display: none; }
@media print {
  @page timetableLandscape { size: A4 landscape; margin: 9mm; }
  @page timetablePortrait { size: A4 portrait; margin: 9mm; }
  body:has(.timetable-print) > :not(.timetable-print) { display: none !important; }
  body:has(.timetable-print) { background: white; }
  .timetable-print { display: block; color: #111; font-family: var(--font-table); }
  .print-landscape { page: timetableLandscape; }
  .print-portrait { page: timetablePortrait; }
  .timetable-print article { break-inside: avoid; padding-bottom: 4mm; }
  .print-landscape article:not(:last-child), .print-portrait article:nth-child(even):not(:last-child) { break-after: page; }
  .timetable-print h1 { margin: 0 0 2mm; color: #111; font-size: 13pt; }
  .timetable-print .timetable-grid { min-width: 0; font-size: 9pt; }
  .timetable-print .timetable-grid td { height: 11mm; }
  .timetable-print .timetable-grid th, .timetable-print .timetable-grid td { padding: 1mm; }
  .timetable-print .grid-lesson, .timetable-print .grid-time { font-size: 7.5pt; padding: 0; }
  .print-legend { margin-top: 2mm; columns: 3; column-gap: 4mm; font-size: 8pt; line-height: 1.35; }
  .print-legend li { break-inside: avoid; }
}
</style>
