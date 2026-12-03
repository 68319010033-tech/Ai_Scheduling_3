<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import TimetableGrid from './TimetableGrid.vue'
import { tr } from '../lib/preferences'

const props = defineProps({ sections: Array, slots: Array, subjects: Array, names: Object, teachers: Object, activeKey: String, disabled: Boolean })
const dialog = ref(null)
const category = ref('group')
const search = ref('')
const visibleEntries = computed(() => {
  const section = props.sections.find((item) => item.mode === category.value)
  const term = search.value.trim().toLowerCase()
  return section?.entries.filter((entry) => entry.title.toLowerCase().includes(term)) ?? []
})
const checked = ref([])
const layout = ref('landscape')
const printable = ref(false)
const busy = ref(false)
const error = ref('')
const chosen = computed(() => props.sections.flatMap((section) =>
  section.entries.filter((entry) => checked.value.includes(entry.key))
))
const pages = computed(() => chosen.value.length)
const subjectMap = computed(() => new Map(props.subjects.map((subject) => [subject.subject_id, subject])))

function open() {
  category.value = props.activeKey?.split(':')[0] || 'group'
  search.value = ''
  checked.value = props.activeKey ? [props.activeKey] : props.sections.find((section) => section.mode === 'group')?.entries.filter((entry) => entry.rows.length).map((entry) => entry.key) ?? []
  error.value = ''
  finishPrint()
  if (dialog.value && !dialog.value.open) dialog.value.showModal()
}
function toggleSection(entries, enabled) {
  const keys = new Set(entries.map((entry) => entry.key))
  checked.value = enabled ? [...new Set([...checked.value, ...keys])] : checked.value.filter((key) => !keys.has(key))
}
function summary(rows) {
  const counts = new Map()
  for (const row of rows) counts.set(row.subject_id, (counts.get(row.subject_id) ?? 0) + 1)
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([id, count]) => ({
    ...subjectMap.value.get(id), subject_id: id, count,
  }))
}
function finishPrint() {
  window.removeEventListener('afterprint', finishPrint)
  window.removeEventListener('focus', finishPrint)
  printable.value = false
  busy.value = false
}
onBeforeUnmount(() => finishPrint())
async function print() {
  if (!chosen.value.length || busy.value) return
  busy.value = true
  error.value = ''
  printable.value = true
  try {
    await nextTick()
    await document.fonts?.ready
    window.addEventListener('afterprint', finishPrint, { once: true })
    window.addEventListener('focus', finishPrint, { once: true })
    window.print()
  } catch (cause) {
    finishPrint()
    error.value = `${tr('เปิดตัวอย่างพิมพ์ไม่ได้', 'Could not open print preview')} · ${cause.message}`
  }
}
</script>

<template>
  <button type="button" class="btn-ghost" :disabled="disabled" @click="open">{{ tr('ส่งออก PDF', 'Export PDF') }}</button>
  <dialog ref="dialog" aria-labelledby="pdf-title" class="m-auto open:flex open:flex-col h-[min(40rem,92dvh)] w-[min(42rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/40" @close="finishPrint">
    <form method="dialog" class="flex items-start justify-between gap-4">
      <h2 id="pdf-title" class="text-xl font-semibold">{{ tr('เลือกตารางสำหรับ PDF', 'Select Timetables for PDF') }}</h2>
      <button class="btn-ghost !px-3 !py-1">{{ tr('ปิด', 'Close') }}</button>
    </form>
    <label class="mt-4 block text-sm font-semibold" for="pdf-layout">{{ tr('รูปแบบกระดาษ A4', 'A4 Page Layout') }}</label>
    <select id="pdf-layout" v-model="layout" class="mt-1 max-w-full rounded-lg border border-slate-300 px-3 py-2" :disabled="busy">
      <option value="landscape">{{ tr('แนวนอน · 1 ตารางต่อหน้า', 'Landscape · 1 timetable per page') }}</option>
      <option value="portrait">{{ tr('แนวตั้ง · 1 ตารางต่อหน้า', 'Portrait · 1 timetable per page') }}</option>
    </select>
    <div class="mt-5 flex gap-1 rounded-xl bg-slate-100 p-1" role="group" :aria-label="tr('ประเภทตาราง', 'Timetable category')">
      <button v-for="section in sections" :key="section.mode" type="button" class="flex-1 rounded-lg px-2 py-2 font-semibold" :class="category === section.mode ? 'bg-primary-700 text-white' : 'text-slate-700'" :aria-pressed="category === section.mode" @click="category = section.mode; search = ''">
        {{ section.label }} ({{ section.entries.filter(entry => checked.includes(entry.key)).length }})
      </button>
    </div>
    <input v-model="search" type="search" :aria-label="tr('ค้นหาตารางในหมวดนี้', 'Search timetables in this category')" :placeholder="tr('ค้นหาจากชื่อหรือรหัส', 'Search by name or ID')" class="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2" />
    <div class="my-2 flex flex-wrap justify-between gap-2 text-sm">
      <button type="button" class="font-semibold text-primary-700 underline" :disabled="!visibleEntries.length" @click="toggleSection(visibleEntries, true)">{{ tr('เลือกทั้งหมดที่แสดง', 'Select all shown') }}</button>
      <button type="button" class="text-slate-700 underline" :disabled="!visibleEntries.length" @click="toggleSection(visibleEntries, false)">{{ tr('ล้างที่แสดง', 'Clear shown') }}</button>
    </div>
    <div class="min-h-16 flex-1 overflow-y-auto rounded-xl border border-slate-200">
      <label v-for="entry in visibleEntries" :key="entry.key" class="flex cursor-pointer items-center gap-3 border-b border-slate-100 px-3 py-2.5 text-sm hover:bg-primary-50">
        <input v-model="checked" type="checkbox" :value="entry.key" class="size-4 shrink-0 accent-emerald-700" />
        {{ entry.title }}
      </label>
      <p v-if="!visibleEntries.length" class="p-4 text-sm">{{ tr('ไม่พบตารางในหมวดนี้', 'No timetables match your search') }}</p>
    </div>
    <footer class="mt-3 flex flex-wrap items-center justify-between gap-2">
      <div aria-live="polite">
        <strong>{{ tr(`เลือก ${chosen.length} ตาราง`, `${chosen.length} selected`) }}</strong> · {{ tr(`ประมาณ ${pages} หน้า`, `~${pages} page(s)`) }}
        <p class="text-sm text-slate-600">{{ tr('เลือก “บันทึกเป็น PDF” ในหน้าต่างพิมพ์', 'Choose “Save as PDF” in the print dialog') }}</p>
      </div>
      <button type="button" class="btn" :disabled="!chosen.length || busy" @click="print">{{ tr('เปิดตัวอย่างพิมพ์', 'Open Print Preview') }}</button>
    </footer>
    <ActionModal v-if="error" error @close="error = ''">{{ error }}</ActionModal>
  </dialog>

  <Teleport to="body">
    <div v-if="printable" class="timetable-print" :class="`print-${layout}`">
      <article v-for="entry in chosen" :key="entry.key">
        <h1>{{ entry.label }} · {{ entry.title }}</h1>
        <table class="print-summary">
          <thead>
            <tr>
              <th>{{ tr('รหัสวิชา', 'Code') }}</th>
              <th>{{ tr('ชื่อวิชา', 'Subject') }}</th>
              <th>{{ tr('ทฤษฎี', 'Theory') }}</th>
              <th>{{ tr('ปฏิบัติ', 'Practice') }}</th>
              <th>{{ tr('หน่วยกิต', 'Credit') }}</th>
              <th>{{ tr('จัดแล้ว (คาบ)', 'Scheduled') }}</th>
            </tr>
          </thead>
          <tbody><tr v-for="subject in summary(entry.rows)" :key="subject.subject_id">
            <td>{{ subject.subject_id }}</td><td>{{ subject.subject_name }}</td><td>{{ subject.theory }}</td>
            <td>{{ subject.practice }}</td><td>{{ subject.credit }}</td><td>{{ subject.count }}</td>
          </tr></tbody>
          <tfoot><tr><th colspan="5">{{ tr('รวมคาบเรียน', 'Total Periods') }}</th><td>{{ entry.rows.length }}</td></tr></tfoot>
        </table>
        <TimetableGrid :rows="entry.rows" :slots="slots" :mode="entry.mode" :names="names" :teachers="teachers" formal periods-only />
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
  .timetable-print article:not(:last-child) { break-after: page; }
  .timetable-print h1 { text-align: center; margin: 0 0 2mm; color: #111; font-size: 13pt; }
  .timetable-print .timetable-grid { min-width: 0; font-size: 9pt; }
  .timetable-print .timetable-grid td { height: 11mm; }
  .timetable-print .timetable-grid th, .timetable-print .timetable-grid td { padding: 1mm; border: 0.5pt solid #000; background: #fff; color: #000; }
  .timetable-print .grid-lesson, .timetable-print .grid-time { font-size: 7.5pt; padding: 0; }
  .print-summary { border-collapse: collapse; width: 76%; margin-bottom: 2mm; font-size: 8pt; line-height: 1.2; text-align: center; }
  .print-summary th, .print-summary td { border: .5pt solid #000; padding: .4mm 1mm; }
  .timetable-print .timetable-grid { border-collapse: separate; border-spacing: 0; border-top: .5pt solid black; border-left: .5pt solid black; }
  .timetable-print .timetable-grid :is(td, th) { border-width: 0 .5pt .5pt 0; }
}
</style>
