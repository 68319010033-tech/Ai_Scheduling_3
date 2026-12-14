<script setup>
import { computed, nextTick, ref } from 'vue'
import { Download } from 'lucide-vue-next'
import TimetableGrid from './TimetableGrid.vue'
import { downloadBlob } from '../lib/csv'
import { renderElementsToPdf } from '../lib/exportPdf'
import { tr } from '../lib/preferences'

const props = defineProps({
  sections: Array,
  slots: Array,
  subjects: Array,
  names: Object,
  teachers: Object,
  advisors: { type: Array, default: () => [] },
  defaultAdvisorId: { type: String, default: '' },
  activeKey: String,
  disabled: Boolean,
})
const dialog = ref(null)
const stage = ref(null)
const category = ref('group')
const search = ref('')
const advisorFilter = ref('')
const visibleEntries = computed(() => {
  const section = props.sections.find((item) => item.mode === category.value)
  const term = search.value.trim().toLowerCase()
  return (section?.entries ?? []).filter((entry) => {
    if (category.value === 'group' && advisorFilter.value && entry.advisorId !== advisorFilter.value) return false
    return `${entry.title} ${entry.advisorLabel ?? ''}`.toLowerCase().includes(term)
  })
})
const checked = ref([])
const layout = ref('landscape')
const rendering = ref(false)
const busy = ref(false)
const progress = ref({ current: 0, total: 0 })
const error = ref('')
const chosen = computed(() => props.sections.flatMap((section) =>
  section.entries.filter((entry) => checked.value.includes(entry.key))
))
const pages = computed(() => chosen.value.length)
const subjectMap = computed(() => new Map(props.subjects.map((subject) => [subject.subject_id, subject])))

function open() {
  category.value = props.activeKey?.split(':')[0] || 'group'
  search.value = ''
  advisorFilter.value = props.defaultAdvisorId || ''
  const groupEntries = props.sections.find((section) => section.mode === 'group')?.entries.filter((entry) =>
    entry.rows.length && (!advisorFilter.value || entry.advisorId === advisorFilter.value)
  ) ?? []
  checked.value = props.activeKey ? [props.activeKey] : groupEntries.map((entry) => entry.key)
  error.value = ''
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

async function exportPdf() {
  if (!chosen.value.length || busy.value) return
  busy.value = true
  error.value = ''
  progress.value = { current: 0, total: chosen.value.length }
  rendering.value = true
  try {
    await nextTick()
    const articles = [...(stage.value?.querySelectorAll('article') ?? [])]
    if (!articles.length) throw new Error(tr('ไม่พบข้อมูลตารางสำหรับสร้าง PDF', 'No timetable pages found to export'))
    const blob = await renderElementsToPdf(articles, {
      layout: layout.value,
      onProgress: (current, total) => { progress.value = { current, total } },
    })
    downloadBlob('timetable.pdf', blob)
    if (dialog.value?.open) dialog.value.close()
  } catch (cause) {
    error.value = `${tr('สร้างไฟล์ PDF ไม่สำเร็จ', 'Failed to generate PDF')} · ${cause.message}`
  } finally {
    rendering.value = false
    busy.value = false
    progress.value = { current: 0, total: 0 }
  }
}
</script>

<template>
  <button type="button" class="btn-ghost" :disabled="disabled" @click="open"><Download class="size-4" /> {{ tr('ดาวน์โหลด PDF', 'Download PDF') }}</button>
  <dialog ref="dialog" aria-labelledby="pdf-title" class="m-auto open:flex open:flex-col h-[min(40rem,92dvh)] w-[min(42rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/40" @cancel="(e) => { if (busy) e.preventDefault() }">
    <form method="dialog" class="flex items-start justify-between gap-4">
      <h2 id="pdf-title" class="text-xl font-semibold">{{ tr('เลือกตารางสำหรับ PDF', 'Select Timetables for PDF') }}</h2>
      <button class="btn-ghost !px-3 !py-1" :disabled="busy">{{ tr('ปิด', 'Close') }}</button>
    </form>
    <label class="mt-4 block text-sm font-semibold" for="pdf-layout">{{ tr('รูปแบบกระดาษ A4', 'A4 Page Layout') }}</label>
    <select id="pdf-layout" v-model="layout" class="mt-1 max-w-full rounded-lg border border-slate-300 px-3 py-2" :disabled="busy">
      <option value="landscape">{{ tr('แนวนอน · 1 ตารางต่อหน้า', 'Landscape · 1 timetable per page') }}</option>
      <option value="portrait">{{ tr('แนวตั้ง · 1 ตารางต่อหน้า', 'Portrait · 1 timetable per page') }}</option>
    </select>
    <div class="mt-5 flex gap-1 rounded-xl bg-slate-100 p-1" role="group" :aria-label="tr('ประเภทตาราง', 'Timetable category')">
      <button v-for="section in sections" :key="section.mode" type="button" class="flex-1 rounded-lg px-2 py-2 font-semibold" :class="category === section.mode ? 'bg-primary-700 text-white' : 'text-slate-700'" :aria-pressed="category === section.mode" :disabled="busy" @click="category = section.mode; search = ''">
        {{ section.label }} ({{ section.entries.filter(entry => checked.includes(entry.key)).length }})
      </button>
    </div>
    <div class="mt-3 flex flex-wrap gap-2">
      <select
        v-if="category === 'group' && advisors.length"
        v-model="advisorFilter"
        class="max-w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        :aria-label="tr('กรองตามครูที่ปรึกษา', 'Filter by advisor')"
        :disabled="busy"
      >
        <option value="">{{ tr('ครูที่ปรึกษาทั้งหมด', 'All advisors') }}</option>
        <option v-for="adv in advisors" :key="adv.advisor_id" :value="adv.advisor_id">
          {{ adv.label }} ({{ adv.group_ids.length }})
        </option>
      </select>
      <input v-model="search" type="search" :aria-label="tr('ค้นหาตารางในหมวดนี้', 'Search timetables in this category')" :placeholder="tr('ค้นหาจากชื่อหรือรหัส', 'Search by name or ID')" class="min-w-40 flex-1 rounded-lg border border-slate-300 px-3 py-2" :disabled="busy" />
    </div>
    <div class="my-2 flex flex-wrap justify-between gap-2 text-sm">
      <button type="button" class="font-semibold text-primary-700 underline" :disabled="busy || !visibleEntries.length" @click="toggleSection(visibleEntries, true)">{{ tr('เลือกทั้งหมดที่แสดง', 'Select all shown') }}</button>
      <button type="button" class="text-slate-700 underline" :disabled="busy || !visibleEntries.length" @click="toggleSection(visibleEntries, false)">{{ tr('ล้างที่แสดง', 'Clear shown') }}</button>
    </div>
    <div class="min-h-16 flex-1 overflow-y-auto rounded-xl border border-slate-200">
      <label v-for="entry in visibleEntries" :key="entry.key" class="flex cursor-pointer items-center justify-between gap-3 border-b border-slate-100 px-3 py-2.5 text-sm hover:bg-primary-50">
        <span class="flex items-center gap-3">
          <input v-model="checked" type="checkbox" :value="entry.key" class="size-4 shrink-0 accent-emerald-700" :disabled="busy" />
          {{ entry.title }}
        </span>
        <span v-if="entry.mode === 'group' && entry.advisorLabel" class="text-xs text-slate-500">{{ entry.advisorLabel }}</span>
      </label>
      <p v-if="!visibleEntries.length" class="p-4 text-sm">{{ tr('ไม่พบตารางในหมวดนี้', 'No timetables match your search') }}</p>
    </div>
    <footer class="mt-3 flex flex-wrap items-center justify-between gap-2">
      <div aria-live="polite">
        <strong>{{ tr(`เลือก ${chosen.length} ตาราง`, `${chosen.length} selected`) }}</strong> · {{ tr(`${pages} หน้า A4`, `${pages} A4 page(s)`) }}
        <p class="text-sm text-slate-600">{{ tr('ดาวน์โหลดไฟล์ timetable.pdf ลงเครื่องโดยตรง', 'Downloads timetable.pdf directly to your device') }}</p>
      </div>
      <button type="button" class="btn" :disabled="!chosen.length || busy" @click="exportPdf">
        <Download class="size-4" />
        {{ busy
          ? tr(`กำลังสร้าง PDF (${progress.current}/${progress.total})…`, `Generating PDF (${progress.current}/${progress.total})…`)
          : tr('ดาวน์โหลด PDF', 'Download PDF') }}
      </button>
    </footer>
    <ActionModal v-if="error" error @close="error = ''">{{ error }}</ActionModal>
  </dialog>

  <!-- พื้นที่เรนเดอร์หน้า PDF นอกจอ (พื้นขาวเสมอแม้เปิด Dark Mode) -->
  <Teleport to="body">
    <div v-if="rendering" ref="stage" class="pdf-render-stage" :class="`pdf-stage-${layout}`" aria-hidden="true">
      <article v-for="entry in chosen" :key="entry.key" class="pdf-page">
        <h1>{{ entry.label }} · {{ entry.title }}</h1>
        <p v-if="entry.mode === 'group' && entry.advisorLabel" class="pdf-advisor">
          {{ tr('ครูที่ปรึกษา:', 'Advisor:') }} {{ entry.advisorLabel }}
        </p>
        <table class="pdf-summary">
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
.pdf-render-stage {
  position: fixed;
  left: -10000px;
  top: 0;
  pointer-events: none;
  z-index: -1;
  background: #fff;
  color: #111;
  font-family: var(--font-table);
}
.pdf-stage-landscape .pdf-page { width: 1080px; }
.pdf-stage-portrait .pdf-page { width: 760px; }
.pdf-page {
  background: #fff;
  color: #111;
  padding: 16px 20px;
  box-sizing: border-box;
}
.pdf-page h1 {
  text-align: center;
  margin: 0 0 4px;
  color: #111 !important;
  font-size: 18px;
  font-weight: 700;
}
.pdf-advisor {
  text-align: center;
  margin: 0 0 10px;
  color: #111 !important;
  font-size: 12px;
  font-weight: 600;
}
.pdf-summary {
  border-collapse: collapse;
  width: 78%;
  margin: 0 auto 10px;
  font-size: 11px;
  line-height: 1.3;
  text-align: center;
  background: #fff;
  color: #111;
}
.pdf-summary th,
.pdf-summary td {
  border: 1px solid #111;
  padding: 3px 6px;
  background: #fff;
  color: #111;
}
.pdf-page .timetable-grid {
  min-width: 0;
  width: 100%;
  font-size: 11px;
  border-collapse: separate;
  border-spacing: 0;
  border-top: 1px solid #111;
  border-left: 1px solid #111;
  background: #fff;
  color: #111;
}
.pdf-page .timetable-grid :is(td, th) {
  border-width: 0 1px 1px 0;
  border-style: solid;
  border-color: #111;
  background: #fff;
  color: #111;
  padding: 4px;
}
.pdf-page .timetable-grid td { height: 54px; }
.pdf-page .grid-lesson,
.pdf-page .grid-time { font-size: 10px; padding: 0; color: #111; }
</style>
