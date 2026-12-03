<script setup>
import { computed, ref, watch } from 'vue'
import { CalendarDays, UploadCloud } from 'lucide-vue-next'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { useRoute, useRouter } from 'vue-router'
import TimetableGrid from '../components/TimetableGrid.vue'
import TimetablePrint from '../components/TimetablePrint.vue'
import { useDataset } from '../stores/dataset'
import { downloadBlob, readCsvFile } from '../lib/csv'
import { COLS } from '../lib/checkSchedule'
import { fetchSchedule, inputTables, saveScheduleResult, scheduleResult, scheduleStorageError } from '../lib/scheduleResult'

const route = useRoute()
const router = useRouter()
const store = useDataset()
const mode = ref('group') // group | teacher | room
const selected = ref('')
const error = ref('')
const query = ref('')
const loading = ref(false)
const formal = ref(false)
const grid = ref(null)
const savingImage = ref(false)
const imageError = ref('')
const rows = computed(() => scheduleResult.value?.rows ?? [])
const sourceName = computed(() => scheduleResult.value?.name ?? '')

const tables = computed(() => scheduleResult.value?.displayTables ?? scheduleResult.value?.tables ?? inputTables(store))
const T = (t) => tables.value[t] ?? []
const slots = computed(() => T('timeslot'))
const nameOf = computed(() => ({
  group: Object.fromEntries(T('student_group').map((r) => [r.group_id, r.group_name])),
  teacher: Object.fromEntries(T('teacher').map((r) => [r.teacher_id, r.teacher_name])),
  room: Object.fromEntries(T('room').map((r) => [r.room_id, r.room_name])),
  subject: Object.fromEntries(T('subject').map((r) => [r.subject_id, r.subject_name])),
}))
const KEY = { group: 'group_id', teacher: 'teacher_id', room: 'room_id' }
const MODES = [['group', 'กลุ่มเรียน'], ['teacher', 'ครู'], ['room', 'ห้อง']]
const sections = computed(() => MODES.map(([kind, label]) => {
  const grouped = new Map()
  for (const row of rows.value) {
    const id = row[KEY[kind]]
    if (!grouped.has(id)) grouped.set(id, [])
    grouped.get(id).push(row)
  }
  const ids = [...new Set([...Object.keys(nameOf.value[kind]), ...grouped.keys()])].filter(Boolean).sort()
  return { mode: kind, label, entries: ids.map((id) => ({
    key: `${kind}:${id}`, mode: kind, label, title: [id, nameOf.value[kind][id]].filter(Boolean).join(' · '), rows: grouped.get(id) ?? [],
  })) }
}))
const selectedRows = computed(() => rows.value.filter((row) => row[KEY[mode.value]] === selected.value))

const options = computed(() => {
  const names = nameOf.value[mode.value]
  const q = query.value.trim().toLocaleLowerCase('th')
  return [...new Set([...Object.keys(names), ...rows.value.map((r) => r[KEY[mode.value]])])]
    .filter((id) => id && `${id} ${names[id] ?? ''}`.toLocaleLowerCase('th').includes(q)).sort()
})
watch(mode, () => { query.value = '' })
watch([options, mode], () => { if (!options.value.includes(selected.value)) selected.value = options.value[0] ?? '' }, { immediate: true })

const teachingSlots = computed(() => new Set(T('timeslot').filter((s) => Number(s.period) !== 5).map((s) => s.timeslot_id)))
const metrics = computed(() => {
  const teachers = new Map(T('teacher').map((r) => [r.teacher_id, 0]))
  const rooms = new Map(T('room').map((r) => [r.room_id, new Set()]))
  for (const row of rows.value) {
    if (!teachingSlots.value.has(row.timeslot_id)) continue
    if (teachers.has(row.teacher_id)) teachers.set(row.teacher_id, teachers.get(row.teacher_id) + 1)
    rooms.get(row.room_id)?.add(row.timeslot_id)
  }
  return { teachers, rooms }
})

// สีวิชาคงที่ ตามสูตรในไกด์
const hue = computed(() => {
  const ids = [...new Set(rows.value.map((r) => r.subject_id))].sort()
  return Object.fromEntries(ids.map((id, i) => [id, Math.round((i * 137.508) % 360)]))
})
async function saveImage() {
  const table = grid.value?.querySelector('table')
  if (!table || savingImage.value) return
  savingImage.value = true
  imageError.value = ''
  const id = selected.value.replace(/[^\p{L}\p{N}._-]/gu, '_')
  const filename = `timetable-${mode.value}-${id}.png`
  try {
    const { toBlob } = await import('html-to-image')
    await document.fonts?.ready
    const blob = await toBlob(table, { backgroundColor: '#fff', pixelRatio: 2 })
    if (!blob) throw new Error('สร้างรูปภาพไม่สำเร็จ')
    downloadBlob(filename, blob)
  } catch (cause) {
    imageError.value = `ดาวน์โหลด PNG ไม่สำเร็จ · ${cause.message}`
  } finally {
    savingImage.value = false
  }
}

async function pickFile(e) {
  const f = e.target.files[0]
  e.target.value = ''
  if (!f) return
  try {
    const p = await readCsvFile(f)
    if (p.parseErrors.length) throw new Error(p.parseErrors.join(' · '))
    if (p.columns.length !== COLS.length || COLS.some((key, index) => p.columns[index] !== key)) {
      throw new Error(`หัวตารางต้องเรียงตาม ${COLS.join(', ')}`)
    }
    if (!p.rows.length) throw new Error('ไฟล์ไม่มีคาบเรียน')
    error.value = ''
    saveScheduleResult({ rows: p.rows, name: f.name, tables: store.ready ? JSON.parse(JSON.stringify(inputTables(store))) : null })
    if ('scheduleId' in route.query) {
      const query = { ...route.query }
      delete query.scheduleId
      await router.replace({ query })
    }
  } catch (e) { error.value = `อ่าน CSV ไม่สำเร็จ · ${e.message}` }
}
watch(() => route.query.scheduleId, async (id, _, onCleanup) => {
  loading.value = false
  error.value = ''
  if (typeof id !== 'string' || !id || id === scheduleResult.value?.id) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  loading.value = true
  try {
    const result = await fetchSchedule(id, { signal: controller.signal })
    if (!controller.signal.aborted) saveScheduleResult({ ...result, id, name: result.name || `ตาราง ${id}` })
  } catch (e) {
    if (!controller.signal.aborted) error.value = `โหลดตารางไม่สำเร็จ · ${e.message}`
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}, { immediate: true })
</script>

<template>
  <div class="workspace">
  <WorkflowHeader :step="4" title="ตารางเรียน" description="สำรวจผลลัพธ์ตามกลุ่มเรียน ครู หรือห้อง พร้อมส่งออกตารางสำหรับใช้งานจริง" />

  <section class="card flex flex-wrap items-center gap-3">
    <span class="icon-tile"><CalendarDays class="size-5" /></span>
    <label class="btn-ghost cursor-pointer">
      <UploadCloud class="size-4" /> โหลด output.csv จากเครื่อง
      <input type="file" accept=".csv" class="sr-only" :disabled="loading" @change="pickFile" />
    </label>
    <span v-if="loading" role="status">กำลังโหลดตาราง…</span>
    <span v-else-if="rows.length" class="text-sm text-slate-600">{{ sourceName }} · {{ rows.length }} คาบตามกลุ่มเรียน</span>
    <span v-else class="text-sm text-slate-500">ยังไม่มีตาราง</span>
    <p v-if="error" class="w-full rounded-lg bg-red-50 px-3 py-2 text-red-700" role="alert">{{ error }}</p>
    <p v-if="scheduleStorageError" class="w-full text-sm text-amber-700" role="status">เบราว์เซอร์เก็บผลตารางไม่ได้ กรุณาส่งออกไฟล์ก่อนรีเฟรช</p>
  </section>
  <section v-if="!rows.length && !loading" class="empty-state">
    <span class="icon-tile !size-16"><CalendarDays class="size-8" /></span>
    <h2 class="mt-4 text-xl font-bold">ยังไม่มีผลตารางเรียน</h2>
    <p class="mx-auto mt-2 max-w-md text-sm text-slate-500">เริ่มจัดตารางจากชุดข้อมูลที่ผ่านการตรวจสอบ หรือโหลดไฟล์ output.csv ที่มีอยู่แล้ว</p>
    <RouterLink to="/generate" class="btn mt-5">ไปจัดตาราง</RouterLink>
  </section>

  <template v-if="rows.length && !loading">
    <p v-if="!slots.length" class="mt-3 text-amber-700">นำเข้าไฟล์ช่วงเวลาเพื่อแสดงตารางและคำนวณตัวชี้วัด</p>
    <section class="card mt-4">
    <h2 class="mb-3 text-lg font-bold">เลือกมุมมองตาราง</h2>
    <div class="flex flex-wrap gap-2">
      <button v-for="[key, label] in MODES" :key="key" class="rounded-lg px-4 py-2" :aria-pressed="mode === key" :class="mode === key ? 'bg-primary-700 text-white' : 'bg-white hover:bg-slate-100'" @click="mode = key">{{ label }}</button>
      <input v-model="query" type="search" placeholder="ค้นหาจากรหัสหรือชื่อ" aria-label="ค้นหาจากรหัสหรือชื่อ" class="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2" />
      <select v-model="selected" :disabled="!options.length" class="max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2" aria-label="เลือกรายการ">
        <option v-if="!options.length" value="">ไม่พบรายการ</option>
        <option v-for="o in options" :key="o" :value="o">{{ o }} · {{ nameOf[mode][o] ?? '' }}</option>
      </select>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-2">
      <template v-if="slots.length">
        <button class="btn-ghost" :aria-pressed="formal" :class="{ 'ring-1 ring-slate-700': formal }" :disabled="savingImage" @click="formal = !formal">ตารางขาวดำ</button>
        <button class="btn-ghost" :disabled="savingImage || !selected" @click="saveImage">{{ savingImage ? 'กำลังสร้างรูป…' : 'ดาวน์โหลด PNG' }}</button>
        <TimetablePrint :sections="sections" :slots="slots" :subjects="T('subject')" :active-key="`${mode}:${selected}`" />
      </template>
      <RouterLink to="/export" class="btn-ghost">ตรวจและส่งออก CSV / Excel</RouterLink>
    </div>
    </section>
    <p v-if="imageError" class="mt-2 text-sm text-red-700" role="alert">{{ imageError }}</p>

    <div v-if="selected && slots.length" ref="grid" class="mt-4 overflow-auto rounded-2xl border border-slate-200 bg-white">
      <TimetableGrid :rows="selectedRows" :slots="slots" :names="nameOf.subject" :colors="hue" :mode="mode" :formal="formal" />
    </div>
    <details v-if="metrics.teachers.size && teachingSlots.size" class="card mt-4" :open="mode === 'teacher'">
      <summary class="cursor-pointer font-semibold">ภาระงานครู</summary>
      <ul class="mt-2 divide-y divide-slate-200">
        <li v-for="[id, count] in metrics.teachers" :key="id" class="flex justify-between gap-4 py-2" :class="{ 'font-semibold': mode === 'teacher' && selected === id }">
          <span>{{ id }} · {{ nameOf.teacher[id] }}</span><span class="shrink-0 tabular-nums">{{ count }} คาบ/สัปดาห์</span>
        </li>
      </ul>
    </details>
    <details v-if="metrics.rooms.size && teachingSlots.size" class="card mt-4" :open="mode === 'room'">
      <summary class="cursor-pointer font-semibold">การใช้ห้อง</summary>
      <p class="mt-2 text-sm text-slate-600">คิดจากจำนวนคาบที่ห้องถูกใช้ หารด้วยคาบสอนทั้งหมดในสัปดาห์</p>
      <ul class="mt-2 divide-y divide-slate-200">
        <li v-for="[id, used] in metrics.rooms" :key="id" class="flex justify-between gap-4 py-2" :class="{ 'font-semibold': mode === 'room' && selected === id }">
          <span>{{ id }} · {{ nameOf.room[id] }}</span><span class="shrink-0 tabular-nums">{{ used.size }}/{{ teachingSlots.size }} คาบ · {{ (100 * used.size / teachingSlots.size).toFixed(1) }}%</span>
        </li>
      </ul>
    </details>
  </template>
  </div>
</template>
