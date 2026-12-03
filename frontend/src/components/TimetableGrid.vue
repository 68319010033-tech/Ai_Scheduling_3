<script setup>
import { computed } from 'vue'

const props = defineProps({
  rows: { type: Array, required: true },
  slots: { type: Array, required: true },
  names: { type: Object, required: true },
  colors: { type: Object, default: () => ({}) },
  mode: { type: String, required: true },
  formal: Boolean,
})

const DAYS = { Mon: 'จันทร์', Tue: 'อังคาร', Wed: 'พุธ', Thu: 'พฤหัสบดี', Fri: 'ศุกร์' }
const periods = computed(() => [...new Set(props.slots.map((s) => Number(s.period)))].sort((a, b) => a - b))
const times = computed(() => periods.value.map((period) => {
  const labels = new Set(props.slots.filter((s) => Number(s.period) === period).map((s) => `${s.start}–${s.end}`))
  return labels.size === 1 ? labels.values().next().value : 'ตามวัน'
}))

const timetable = computed(() => {
  const slots = new Map(props.slots.map((slot) => [slot.timeslot_id, slot]))
  const cells = new Map()
  for (const row of props.rows) {
    const slot = slots.get(row.timeslot_id)
    if (!slot) continue
    const key = `${slot.day}|${Number(slot.period)}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(row)
  }
  return Object.entries(DAYS).filter(([day]) => props.slots.some((slot) => slot.day === day)).map(([day, label]) => {
    const blocks = []
    const daySlots = new Map(props.slots.filter((slot) => slot.day === day).map((slot) => [Number(slot.period), slot]))
    for (let index = 0; index < periods.value.length; index++) {
      const period = periods.value[index]
      const lessons = cells.get(`${day}|${period}`) ?? []
      let end = index
      if (props.formal && period !== 5 && lessons.length === 1) {
        const lesson = lessons[0]
        while (periods.value[end + 1] === periods.value[end] + 1 && periods.value[end + 1] !== 5) {
          const next = cells.get(`${day}|${periods.value[end + 1]}`)
          if (next?.length !== 1 || !['subject_id', 'teacher_id', 'room_id', 'group_id'].every((key) => next[0][key] === lesson[key])) break
          end++
        }
      }
      const startSlot = daySlots.get(period)
      const endSlot = daySlots.get(periods.value[end])
      const time = times.value.slice(index, end + 1).includes('ตามวัน') && startSlot && endSlot
        ? `${startSlot.start}–${endSlot.end}` : ''
      blocks.push({ period, lessons, span: end - index + 1, time })
      index = end
    }
    return { day, label, blocks }
  })
})

function cellStyle(id) {
  if (props.formal) return undefined
  const hue = props.colors[id]
  return { background: `hsl(${hue} 76% 90%)`, border: `2px solid hsl(${hue} 52% 64%)`, color: `hsl(${hue} 55% 20%)` }
}
</script>

<template>
  <table class="timetable-grid" :class="{ 'timetable-formal': formal }" aria-label="ตารางรายสัปดาห์">
    <thead>
      <tr>
        <th scope="col">วัน / คาบ</th>
        <th v-for="(period, index) in periods" :key="period" scope="col">
          {{ period }}<span class="grid-time">{{ times[index] }}</span>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="{ day, label, blocks } in timetable" :key="day">
        <th scope="row">{{ label }}</th>
        <td v-for="block in blocks" :key="block.period" :colspan="block.span" :class="{ 'grid-break': block.period === 5 }">
          <span v-if="block.time" class="grid-time">{{ block.time }}</span>
          <span v-if="block.period === 5">พัก</span>
          <div v-for="(lesson, index) in block.lessons" :key="index" class="grid-lesson" :style="cellStyle(lesson.subject_id)">
            <strong>{{ lesson.subject_id }}</strong>
            <span v-if="!formal" class="block">{{ names[lesson.subject_id] }}</span>
            <span v-if="mode !== 'group'" class="block">{{ lesson.group_id }}</span>
            <span class="block">{{ lesson.teacher_id }} [{{ lesson.room_id }}]</span>
          </div>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style>
.timetable-grid { width: 100%; min-width: 900px; table-layout: fixed; border-collapse: collapse; background: #fff; font-family: var(--font-table); font-size: .875rem; }
.timetable-grid th, .timetable-grid td { border: 1px solid #cbd5e1; padding: .35rem; overflow-wrap: anywhere; }
.timetable-grid thead th, .timetable-grid tbody th, .grid-break { background: #f1f5f9; }
.timetable-grid td { height: 5rem; vertical-align: top; }
.grid-time { display: block; font-size: .75rem; font-weight: normal; }
.grid-break { text-align: center; }
.grid-lesson { padding: .2rem; border-radius: .25rem; line-height: 1.35; font-size: .75rem; }
.timetable-formal { color: #111; }
.timetable-formal th, .timetable-formal td { border-color: #555; }
.timetable-formal thead th, .timetable-formal tbody th, .timetable-formal .grid-break { background: #fff; }
</style>
