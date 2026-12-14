<script setup>
import { computed, nextTick, ref } from 'vue'
import { Download } from 'lucide-vue-next'
import { downloadBlob } from '../lib/csv'
import { renderElementsToPdf } from '../lib/exportPdf'
import { downloadWorkbook } from '../lib/exportWorkbook'
import { buildFormalSheetData } from '../lib/formalSheet'
import { tr } from '../lib/preferences'

const props = defineProps({
  format: { type: String, default: 'pdf' }, // 'pdf' | 'excel' | 'word'
  rows: { type: Array, default: () => [] },
  sections: Array,
  slots: Array,
  subjects: Array,
  names: Object,
  teachers: Object,
  tables: { type: Object, default: () => ({}) },
  advisors: { type: Array, default: () => [] },
  defaultAdvisorId: { type: String, default: '' },
  activeKey: String,
  disabled: Boolean,
})
const isPdf = computed(() => props.format === 'pdf')
const isExcel = computed(() => props.format === 'excel')
const isWord = computed(() => props.format === 'word')
const titleId = computed(() => `export-modal-title-${props.format}`)
const layoutId = computed(() => `export-modal-layout-${props.format}`)
const formatLabel = computed(() => (isExcel.value ? 'Excel' : isWord.value ? 'Word' : 'PDF'))
const fileExt = computed(() => (isExcel.value ? 'xlsx' : isWord.value ? 'docx' : 'pdf'))
const triggerLabel = computed(() => tr(`ดาวน์โหลด ${formatLabel.value}`, `Download ${formatLabel.value}`))
const modalTitle = computed(() => tr(`เลือกตารางสำหรับ ${formatLabel.value}`, `Select Timetables for ${formatLabel.value}`))
const unitLabel = computed(() =>
  isPdf.value
    ? tr(`${pages.value} หน้า A4`, `${pages.value} A4 page(s)`)
    : isExcel.value
      ? tr(`${pages.value} ชีต`, `${pages.value} sheet(s)`)
      : tr(`${pages.value} หน้า`, `${pages.value} page(s)`)
)
const footerHint = computed(() => {
  const filename = `timetable.${fileExt.value}`
  return tr(`ดาวน์โหลดไฟล์ ${filename} ลงเครื่องโดยตรง`, `Downloads ${filename} directly to your device`)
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

const effectiveTables = computed(() => ({
  timeslot: props.tables?.timeslot ?? props.slots ?? [],
  subject: props.tables?.subject ?? props.subjects ?? [],
  student_group: props.tables?.student_group ?? [],
  room: props.tables?.room ?? [],
  teacher: props.tables?.teacher ?? Object.entries(props.teachers ?? {}).map(([teacher_id, teacher_name]) => ({ teacher_id, teacher_name })),
  advisors: props.tables?.advisors ?? props.advisors ?? [],
}))

const sheetPages = computed(() => chosen.value.map((entry) => {
  const entityId = entry.id || entry.key.split(':').slice(1).join(':')
  return {
    key: entry.key,
    data: buildFormalSheetData({
      rows: entry.rows,
      tables: effectiveTables.value,
      mode: entry.mode,
      id: entityId,
    }),
  }
}))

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

async function runExport() {
  if (!chosen.value.length || busy.value) return
  busy.value = true
  error.value = ''
  progress.value = { current: 0, total: chosen.value.length }
  const suffix = advisorFilter.value ? `-${advisorFilter.value}` : ''
  const filename = `timetable${suffix}.${fileExt.value}`
  try {
    if (isExcel.value) {
      const safeTables = JSON.parse(JSON.stringify(effectiveTables.value))
      await downloadWorkbook(props.rows, safeTables, { entries: chosen.value, filename })
      if (dialog.value?.open) dialog.value.close()
      return
    }
    if (isWord.value) {
      const { createWord } = await import('../lib/exportWord')
      const blob = await createWord(props.rows, effectiveTables.value, { entries: chosen.value })
      downloadBlob(filename, blob)
      if (dialog.value?.open) dialog.value.close()
      return
    }
    rendering.value = true
    await nextTick()
    const articles = [...(stage.value?.querySelectorAll('article') ?? [])]
    if (!articles.length) throw new Error(tr('ไม่พบข้อมูลตารางสำหรับสร้าง PDF', 'No timetable pages found to export'))
    const blob = await renderElementsToPdf(articles, {
      layout: layout.value,
      onProgress: (current, total) => { progress.value = { current, total } },
    })
    downloadBlob(filename, blob)
    if (dialog.value?.open) dialog.value.close()
  } catch (cause) {
    error.value = `${tr(`สร้างไฟล์ ${formatLabel.value} ไม่สำเร็จ`, `Failed to generate ${formatLabel.value}`)} · ${cause.message}`
  } finally {
    rendering.value = false
    busy.value = false
    progress.value = { current: 0, total: 0 }
  }
}
</script>

<template>
  <button type="button" class="btn-ghost" :disabled="disabled" @click="open"><Download class="size-4" /> {{ triggerLabel }}</button>
  <dialog ref="dialog" :aria-labelledby="titleId" class="m-auto open:flex open:flex-col h-[min(40rem,92dvh)] w-[min(42rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/40" @cancel="(e) => { if (busy) e.preventDefault() }">
    <form method="dialog" class="flex items-start justify-between gap-4">
      <h2 :id="titleId" class="text-xl font-semibold">{{ modalTitle }}</h2>
      <button class="btn-ghost !px-3 !py-1" :disabled="busy">{{ tr('ปิด', 'Close') }}</button>
    </form>
    <template v-if="isPdf">
      <label class="mt-4 block text-sm font-semibold" :for="layoutId">{{ tr('รูปแบบกระดาษ A4', 'A4 Page Layout') }}</label>
      <select :id="layoutId" v-model="layout" class="mt-1 max-w-full rounded-lg border border-slate-300 px-3 py-2" :disabled="busy">
        <option value="landscape">{{ tr('แนวนอน · 1 ตารางต่อหน้า', 'Landscape · 1 timetable per page') }}</option>
        <option value="portrait">{{ tr('แนวตั้ง · 1 ตารางต่อหน้า', 'Portrait · 1 timetable per page') }}</option>
      </select>
    </template>
    <div class="flex gap-1 rounded-xl bg-slate-100 p-1" :class="isPdf ? 'mt-5' : 'mt-4'" role="group" :aria-label="tr('ประเภทตาราง', 'Timetable category')">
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
        <strong>{{ tr(`เลือก ${chosen.length} ตาราง`, `${chosen.length} selected`) }}</strong> · {{ unitLabel }}
        <p class="text-sm text-slate-600">{{ footerHint }}</p>
      </div>
      <button type="button" class="btn" :disabled="!chosen.length || busy" @click="runExport">
        <Download class="size-4" />
        {{ busy
          ? (isPdf
            ? tr(`กำลังสร้าง PDF (${progress.current}/${progress.total})…`, `Generating PDF (${progress.current}/${progress.total})…`)
            : tr(`กำลังสร้าง ${formatLabel}…`, `Generating ${formatLabel}…`))
          : triggerLabel }}
      </button>
    </footer>
    <ActionModal v-if="error" error @close="error = ''">{{ error }}</ActionModal>
  </dialog>

  <!-- พื้นที่เรนเดอร์หน้า PDF นอกจอ รูปแบบตารางเรียนทางการ (ไม่มีโลโก้ และพื้นขาวเสมอแม้เปิด Dark Mode) -->
  <Teleport v-if="isPdf" to="body">
    <div v-if="rendering" ref="stage" class="pdf-render-stage" :class="`pdf-stage-${layout}`" aria-hidden="true">
      <article v-for="page in sheetPages" :key="page.key" class="pdf-page">
        <div class="pdf-formal-top">
          <div class="pdf-formal-info">
            <h1 class="pdf-formal-title">{{ page.data.title }}</h1>
            <dl class="pdf-formal-meta">
              <template v-for="meta in page.data.metaRows" :key="meta.label">
                <dt>{{ meta.label }}</dt>
                <dd>{{ meta.value }}</dd>
              </template>
            </dl>
          </div>
          <div class="pdf-formal-summary-wrap">
            <table class="pdf-formal-summary">
              <thead>
                <tr>
                  <th class="col-code">รหัสวิชา</th>
                  <th class="col-name">ชื่อวิชา</th>
                  <th class="col-num">ท</th>
                  <th class="col-num">ป</th>
                  <th class="col-num">น</th>
                  <th class="col-num">ช</th>
                  <th class="col-code">รหัสวิชา</th>
                  <th class="col-name">ชื่อวิชา</th>
                  <th class="col-num">ท</th>
                  <th class="col-num">ป</th>
                  <th class="col-num">น</th>
                  <th class="col-num">ช</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(sRow, sIdx) in page.data.summaryRows" :key="sIdx">
                  <td>{{ sRow.left ? sRow.left.subject_id : '' }}</td>
                  <td class="cell-left">{{ sRow.left ? sRow.left.subject_name : '' }}</td>
                  <td>{{ sRow.left ? sRow.left.theory : '' }}</td>
                  <td>{{ sRow.left ? sRow.left.practice : '' }}</td>
                  <td>{{ sRow.left ? sRow.left.credit : '' }}</td>
                  <td>{{ sRow.left ? sRow.left.hours : '' }}</td>
                  <template v-if="sRow.isTotalRow">
                    <td colspan="2" class="cell-bold">รวม</td>
                    <td class="cell-bold">{{ page.data.totals.theory }}</td>
                    <td class="cell-bold">{{ page.data.totals.practice }}</td>
                    <td class="cell-bold">{{ page.data.totals.credit }}</td>
                    <td class="cell-bold">{{ page.data.totals.hours }}</td>
                  </template>
                  <template v-else>
                    <td>{{ sRow.right ? sRow.right.subject_id : '' }}</td>
                    <td class="cell-left">{{ sRow.right ? sRow.right.subject_name : '' }}</td>
                    <td>{{ sRow.right ? sRow.right.theory : '' }}</td>
                    <td>{{ sRow.right ? sRow.right.practice : '' }}</td>
                    <td>{{ sRow.right ? sRow.right.credit : '' }}</td>
                    <td>{{ sRow.right ? sRow.right.hours : '' }}</td>
                  </template>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="pdf-formal-divider" />

        <table class="pdf-formal-grid">
          <thead>
            <tr>
              <th class="col-day">วัน/คาบ/เวลา</th>
              <th v-for="p in page.data.periods" :key="p.period">
                <div class="pdf-period-num">{{ p.period }}</div>
                <div v-if="p.time" class="pdf-period-time">{{ p.time }}</div>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="dayRow in page.data.dayRows" :key="dayRow.day">
              <th class="col-day-label">{{ dayRow.label }}</th>
              <td v-for="block in dayRow.blocks" :key="block.period" :colspan="block.span">
                <div v-if="block.isBreak" class="pdf-cell-break">พัก</div>
                <div v-else-if="block.lines.length" class="pdf-cell-lesson">
                  <div v-for="(line, lIdx) in block.lines" :key="lIdx">{{ line }}</div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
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
  color: #000;
  font-family: var(--font-table);
}
.pdf-stage-landscape .pdf-page { width: 1120px; }
.pdf-stage-portrait .pdf-page { width: 820px; }
.pdf-page {
  background: #fff;
  color: #000;
  padding: 14px 16px;
  box-sizing: border-box;
}
.pdf-formal-top {
  display: grid;
  grid-template-columns: 28% 72%;
  align-items: stretch;
  gap: 0;
}
.pdf-formal-info {
  padding: 6px 12px 6px 4px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.pdf-formal-title {
  text-align: center;
  margin: 0 0 10px;
  color: #000 !important;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.3;
}
.pdf-formal-meta {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 3px 10px;
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: #000;
}
.pdf-formal-meta dt {
  font-weight: 700;
  white-space: nowrap;
  color: #000;
}
.pdf-formal-meta dd {
  margin: 0;
  color: #000;
  overflow-wrap: anywhere;
}
.pdf-formal-summary-wrap {
  min-width: 0;
}
.pdf-formal-summary {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 10.5px;
  line-height: 1.25;
  text-align: center;
  background: #fff;
  color: #000;
}
.pdf-formal-summary th,
.pdf-formal-summary td {
  border: 1px solid #000;
  padding: 2.5px 4px;
  background: #fff;
  color: #000;
  vertical-align: middle;
  overflow-wrap: anywhere;
}
.pdf-formal-summary th { font-weight: 700; }
.pdf-formal-summary .col-code { width: 10%; }
.pdf-formal-summary .col-name { width: 26%; }
.pdf-formal-summary .col-num { width: 3.5%; }
.pdf-formal-summary .cell-left { text-align: left; }
.pdf-formal-summary .cell-bold { font-weight: 700; }
.pdf-formal-divider {
  border-top: 3px double #000;
  margin: 3px 0;
}
.pdf-formal-grid {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 11px;
  line-height: 1.35;
  text-align: center;
  background: #fff;
  color: #000;
}
.pdf-formal-grid th,
.pdf-formal-grid td {
  border: 1px solid #000;
  padding: 4px 3px;
  background: #fff;
  color: #000;
  vertical-align: middle;
  overflow-wrap: anywhere;
}
.pdf-formal-grid .col-day,
.pdf-formal-grid .col-day-label {
  width: 9.5%;
  font-weight: 700;
}
.pdf-period-num {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.2;
}
.pdf-period-time {
  font-size: 9.5px;
  font-weight: 700;
  white-space: nowrap;
  line-height: 1.2;
}
.pdf-formal-grid tbody td {
  height: 70px;
}
.pdf-cell-break {
  font-size: 12px;
  font-weight: 400;
}
.pdf-cell-lesson {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  font-size: 11px;
  line-height: 1.25;
}
</style>
