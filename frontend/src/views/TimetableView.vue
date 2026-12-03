<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useDataset } from '../stores/dataset'
import { readCsvFile } from '../lib/csv'
import { COLS } from '../lib/checkSchedule'
import { fetchSchedule, inputTables, scheduleResult } from '../lib/scheduleResult'

const route = useRoute()
const store = useDataset()
const mode = ref('group') // group | teacher | room
const selected = ref('')
const error = ref('')
const query = ref('')
const loading = ref(false)
const rows = computed(() => scheduleResult.value?.rows ?? [])
const sourceName = computed(() => scheduleResult.value?.name ?? '')

const DAYS = { Mon: 'จันทร์', Tue: 'อังคาร', Wed: 'พุธ', Thu: 'พฤหัสบดี', Fri: 'ศุกร์' }
const tables = computed(() => scheduleResult.value?.tables ?? inputTables(store))
const T = (t) => tables.value[t] ?? []
const slot = computed(() => Object.fromEntries(T('timeslot').map((s) => [s.timeslot_id, s])))
const nameOf = computed(() => ({
  group: Object.fromEntries(T('student_group').map((r) => [r.group_id, r.group_name])),
  teacher: Object.fromEntries(T('teacher').map((r) => [r.teacher_id, r.teacher_name])),
  room: Object.fromEntries(T('room').map((r) => [r.room_id, r.room_name])),
  subject: Object.fromEntries(T('subject').map((r) => [r.subject_id, r.subject_name])),
}))
const KEY = { group: 'group_id', teacher: 'teacher_id', room: 'room_id' }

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

const days = computed(() => Object.keys(DAYS).filter((d) => T('timeslot').some((s) => s.day === d)))
const periods = computed(() => [...new Set(T('timeslot').map((s) => +s.period))].sort((a, b) => a - b))
const head = (p) => { const s = T('timeslot').find((x) => +x.period === p); return s ? `${s.start}–${s.end}` : '' }

const cells = computed(() => {
  const m = {}
  for (const r of rows.value) {
    if (r[KEY[mode.value]] !== selected.value) continue
    const s = slot.value[r.timeslot_id]
    if (!s) continue
    ;(m[`${s.day}|${+s.period}`] ??= []).push(r)
  }
  return m
})

// สีวิชาคงที่ ตามสูตรในไกด์
const hue = computed(() => {
  const ids = [...new Set(rows.value.map((r) => r.subject_id))].sort()
  return Object.fromEntries(ids.map((id, i) => [id, Math.round((i * 137.508) % 360)]))
})
const style = (id) => ({
  background: `hsl(${hue.value[id]} 76% 90%)`,
  border: `2px solid hsl(${hue.value[id]} 52% 64%)`,
  color: `hsl(${hue.value[id]} 55% 20%)`,
})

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
    scheduleResult.value = { rows: p.rows, name: f.name }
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
    if (!controller.signal.aborted) scheduleResult.value = { ...result, id, name: `ตาราง ${id}` }
  } catch (e) {
    if (!controller.signal.aborted) error.value = `โหลดตารางไม่สำเร็จ · ${e.message}`
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}, { immediate: true })
</script>

<template>
  <h1 class="text-2xl font-bold">ตารางเรียน</h1>
  <p class="text-slate-600">เลือกดูตามกลุ่มเรียน ครู หรือห้อง</p>

  <section class="card mt-4 flex flex-wrap items-center gap-3">
    <label class="btn-ghost cursor-pointer">
      โหลด output.csv จากเครื่อง
      <input type="file" accept=".csv" class="sr-only" :disabled="loading" @change="pickFile" />
    </label>
    <span v-if="loading" role="status">กำลังโหลดตาราง…</span>
    <span v-else-if="rows.length" class="text-sm text-slate-600">{{ sourceName }} · {{ rows.length }} คาบตามกลุ่มเรียน</span>
    <span v-else class="text-sm text-slate-500">ยังไม่มีตาราง</span>
    <p v-if="error" class="w-full rounded-lg bg-red-50 px-3 py-2 text-red-700" role="alert">{{ error }}</p>
  </section>

  <template v-if="rows.length && !loading">
    <p v-if="!periods.length" class="mt-3 text-amber-700">นำเข้าไฟล์ช่วงเวลาเพื่อแสดงตารางและคำนวณตัวชี้วัด</p>
    <section class="mt-4 flex flex-wrap gap-2">
      <button v-for="m in [['group', 'กลุ่มเรียน'], ['teacher', 'ครู'], ['room', 'ห้อง']]" :key="m[0]" class="rounded-lg px-4 py-2" :aria-pressed="mode === m[0]" :class="mode === m[0] ? 'bg-primary-700 text-white' : 'bg-white hover:bg-slate-100'" @click="mode = m[0]">{{ m[1] }}</button>
      <input v-model="query" type="search" placeholder="ค้นหาจากรหัสหรือชื่อ" aria-label="ค้นหาจากรหัสหรือชื่อ" class="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2" />
      <select v-model="selected" :disabled="!options.length" class="max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2" aria-label="เลือกรายการ">
        <option v-if="!options.length" value="">ไม่พบรายการ</option>
        <option v-for="o in options" :key="o" :value="o">{{ o }} · {{ nameOf[mode][o] ?? '' }}</option>
      </select>
    </section>
    <RouterLink to="/export" class="btn-ghost mt-3">ตรวจและส่งออกตารางนี้</RouterLink>

    <div v-if="selected && periods.length" class="mt-4 overflow-auto rounded-2xl border border-slate-200 bg-white">
      <table class="w-full min-w-[900px] table-fixed border-collapse font-table text-sm">
        <thead>
          <tr class="bg-slate-50">
            <th class="w-20 border border-slate-200 p-2">วัน / คาบ</th>
            <th v-for="p in periods" :key="p" class="border border-slate-200 p-2">
              {{ p }}<span class="block text-xs font-normal text-slate-500">{{ head(p) }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="d in days" :key="d">
            <th class="border border-slate-200 bg-slate-50 p-2">{{ DAYS[d] }}</th>
            <td v-for="p in periods" :key="p" class="h-20 border border-slate-200 p-1 align-top" :class="p === 5 ? 'bg-slate-100 text-center text-slate-400' : ''">
              <span v-if="p === 5">พัก</span>
              <div v-for="(r, i) in cells[`${d}|${p}`] ?? []" :key="i" class="rounded p-1 text-xs leading-snug" :style="style(r.subject_id)">
                <b>{{ r.subject_id }}</b>
                <span class="block truncate">{{ nameOf.subject[r.subject_id] }}</span>
                <span v-if="mode !== 'group'" class="block">{{ r.group_id }}</span>
                <span v-if="mode !== 'teacher'" class="block">{{ r.teacher_id }}</span>
                <span v-if="mode !== 'room'" class="block">{{ r.room_id }}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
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
</template>
