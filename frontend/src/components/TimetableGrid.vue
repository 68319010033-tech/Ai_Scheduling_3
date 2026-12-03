<script setup>
import { computed, onBeforeUnmount } from 'vue'
import { dayName, tr } from '../lib/preferences'

const props = defineProps({
  rows: { type: Array, required: true },
  slots: { type: Array, required: true },
  names: { type: Object, required: true },
  teachers: { type: Object, required: true },
  colors: { type: Object, default: () => ({}) },
  mode: { type: String, required: true },
  formal: Boolean,
  periodsOnly: Boolean,
  ruleLabels: Map,
  leaderMeeting: Boolean,
  editable: Boolean,
  editMode: Boolean,
  activeBlockId: { type: String, default: '' },
  draggingBlockId: { type: String, default: '' },
  activeBlockLength: { type: Number, default: 0 },
  validCells: { type: Object, default: () => new Set() },
  hoverCells: { type: Object, default: () => new Set() },
  hoverSwapBlockId: { type: String, default: '' },
  blockedReasons: { type: Object, default: () => ({}) },
  loadingDestinations: Boolean,
})

const emit = defineEmits([
  'lesson-click',
  'cell-click',
  'cell-hover',
  'drag-start',
  'drag-move',
  'drag-end',
  'drag-cancel',
])

const DAY_CODES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
const periods = computed(() => [...new Set(props.slots.map((s) => Number(s.period)))].sort((a, b) => a - b))
const times = computed(() => periods.value.map((period) => {
  const labels = new Set(props.slots.filter((s) => Number(s.period) === period).map((s) => `${s.start}–${s.end}`))
  return labels.size === 1 ? labels.values().next().value : tr('ตามวัน', 'Varies')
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
  const variesLabel = tr('ตามวัน', 'Varies')
  return DAY_CODES.filter((day) => props.slots.some((slot) => slot.day === day)).map((day) => {
    const label = dayName(day)
    const blocks = []
    const daySlots = new Map(props.slots.filter((slot) => slot.day === day).map((slot) => [Number(slot.period), slot]))
    for (let index = 0; index < periods.value.length; index++) {
      const period = periods.value[index]
      const lessons = cells.get(`${day}|${period}`) ?? []
      let end = index
      if (period !== 5 && lessons.length === 1) {
        const lesson = lessons[0]
        const hasEventId = Boolean(lesson.event_id)
        const shouldMerge = props.editable ? hasEventId : props.formal
        if (shouldMerge) {
          while (periods.value[end + 1] === periods.value[end] + 1 && periods.value[end + 1] !== 5) {
            const next = cells.get(`${day}|${periods.value[end + 1]}`)
            if (next?.length !== 1) break
            const same = props.editable && hasEventId
              ? next[0].event_id === lesson.event_id
              : ['subject_id', 'teacher_id', 'room_id', 'group_id'].every((key) => next[0][key] === lesson[key])
            if (!same) break
            end++
          }
        }
      }
      const startSlot = daySlots.get(period)
      const endSlot = daySlots.get(periods.value[end])
      const time = times.value.slice(index, end + 1).includes(variesLabel) && startSlot && endSlot
        ? `${startSlot.start}–${endSlot.end}` : ''
      const eventId = lessons.length === 1 && lessons[0].event_id ? String(lessons[0].event_id) : ''
      blocks.push({
        day,
        period,
        endPeriod: periods.value[end],
        lessons,
        span: end - index + 1,
        time,
        eventId,
      })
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

const showMarkers = computed(() => Boolean(props.editable && props.activeBlockId && !props.loadingDestinations))

function cellKey(day, period) {
  return `${day}|${period}`
}

function isValidEmptyCell(block) {
  return showMarkers.value && block.period !== 5 && block.lessons.length === 0 && props.validCells.has(cellKey(block.day, block.period))
}

function isHoverTargetCell(block) {
  return Boolean(props.activeBlockId && props.hoverCells.has(cellKey(block.day, block.period)))
}

function blockedReasonFor(block) {
  if (!showMarkers.value || block.period === 5 || block.lessons.length > 0) return ''
  if (props.validCells.has(cellKey(block.day, block.period))) return ''
  return props.blockedReasons[cellKey(block.day, block.period)] || ''
}

function conflictLabel(reason) {
  if (/^H4 /.test(reason)) return tr('ครูติดสอน', 'Teacher busy')
  if (/^H2 /.test(reason)) return tr('ชนพักกลางวัน', 'Lunch break')
  if (/^(ห้อง |Room )/.test(reason)) return tr('ห้องที่เลือกไม่ว่าง', 'Selected room busy')
  const separator = reason.indexOf(':')
  if (separator < 0) return tr('ติดเงื่อนไขตาราง', 'Timetable constraint')
  return reason.slice(0, separator).replace(/^H[0-9]+(?:\/H[0-9]+)? /, '')
}

function cellClasses(block) {
  const valid = isValidEmptyCell(block)
  const hovered = isHoverTargetCell(block)
  const blocked = Boolean(blockedReasonFor(block))
  return {
    'grid-break': block.period === 5,
    'grid-slot-valid': valid,
    'grid-slot-hover': hovered,
    'grid-slot-blocked': blocked,
  }
}

function lessonClasses(lesson, block) {
  const id = lesson.event_id ? String(lesson.event_id) : block.eventId
  return {
    'grid-lesson-muted': props.ruleLabels && !props.ruleLabels.get(lesson)?.length,
    'grid-lesson-interactive': Boolean(id || !props.editable),
    'grid-lesson-draggable': Boolean(props.editable && id),
    'grid-lesson-touch-drag': Boolean(props.editable && props.editMode && id),
    'grid-lesson-active': Boolean(id && props.activeBlockId === id),
    'grid-lesson-dragging': Boolean(id && props.draggingBlockId === id),
    'grid-lesson-swap-target': Boolean(id && props.hoverSwapBlockId === id && id !== props.draggingBlockId),
  }
}

// การจัดการ Pointer Events (แยกคลิกธรรมดาออกจากการลาก >= 6px)
let pointerState = null
let suppressClick = false
let suppressTimer = null

function clearSuppressSoon() {
  clearTimeout(suppressTimer)
  suppressTimer = setTimeout(() => { suppressClick = false }, 60)
}

function hitTestCell(clientX, clientY) {
  const elements = document.elementsFromPoint(clientX, clientY)
  for (const el of elements) {
    const td = el.closest?.('td[data-cell-day]')
    if (td) {
      return {
        day: td.dataset.cellDay || '',
        period: Number(td.dataset.cellPeriod || 0),
        targetBlockId: td.dataset.blockId || '',
      }
    }
  }
  return { day: '', period: 0, targetBlockId: '' }
}

function cleanupWindowListeners() {
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerCancel)
  window.removeEventListener('blur', onWindowBlur)
}

function onLessonPointerDown(e, lesson, block) {
  const blockId = lesson.event_id ? String(lesson.event_id) : block.eventId
  if (!props.editable || !blockId) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  if (e.pointerType !== 'mouse' && !props.editMode) return

  if (e.pointerType === 'mouse') e.preventDefault()

  pointerState = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    blockId,
    lesson,
    block,
    started: false,
  }
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp)
  window.addEventListener('pointercancel', onWindowPointerCancel)
  window.addEventListener('blur', onWindowBlur)
}

function onWindowBlur() {
  if (!pointerState) return
  const wasStarted = pointerState.started
  pointerState = null
  cleanupWindowListeners()
  if (wasStarted) emit('drag-cancel')
}

function onWindowPointerMove(e) {
  if (!pointerState || e.pointerId !== pointerState.pointerId) return
  if (e.pointerType === 'mouse' && e.buttons === 0) {
    onWindowBlur()
    return
  }
  const dist = Math.hypot(e.clientX - pointerState.startX, e.clientY - pointerState.startY)
  if (!pointerState.started && dist >= 6) {
    pointerState.started = true
    emit('drag-start', {
      blockId: pointerState.blockId,
      lesson: pointerState.lesson,
      x: e.clientX,
      y: e.clientY,
    })
  }
  if (pointerState.started) {
    const hit = hitTestCell(e.clientX, e.clientY)
    emit('drag-move', { x: e.clientX, y: e.clientY, ...hit })
  }
}

function onWindowPointerUp(e) {
  if (!pointerState || e.pointerId !== pointerState.pointerId) return
  const current = pointerState
  pointerState = null
  cleanupWindowListeners()
  suppressClick = true
  clearSuppressSoon()

  if (current.started) {
    const hit = hitTestCell(e.clientX, e.clientY)
    emit('drag-end', { blockId: current.blockId, ...hit })
  } else {
    emit('lesson-click', { lesson: current.lesson, blockId: current.blockId, block: current.block })
  }
}

function onWindowPointerCancel(e) {
  if (!pointerState || e.pointerId !== pointerState.pointerId) return
  const wasStarted = pointerState.started
  pointerState = null
  cleanupWindowListeners()
  if (wasStarted) emit('drag-cancel')
}

function onLessonClick(lesson, block) {
  if (suppressClick) return
  const blockId = lesson.event_id ? String(lesson.event_id) : block.eventId
  emit('lesson-click', { lesson, blockId, block })
}

function onEmptyCellClick(block) {
  if (suppressClick) return
  if (!props.editable || block.period === 5 || block.lessons.length > 0) return
  emit('cell-click', { day: block.day, period: block.period })
}

function onEmptyCellHover(block) {
  if (!props.editable || props.draggingBlockId || !props.activeBlockId) return
  if (block && block.period !== 5 && block.lessons.length === 0) {
    emit('cell-hover', { day: block.day, period: block.period })
  } else {
    emit('cell-hover', { day: '', period: 0 })
  }
}

onBeforeUnmount(() => {
  cleanupWindowListeners()
  clearTimeout(suppressTimer)
})
</script>

<template>
  <table class="timetable-grid" :class="{ 'timetable-formal': formal, 'timetable-dragging': Boolean(draggingBlockId) }" :aria-label="tr('ตารางรายสัปดาห์', 'Weekly timetable')">
    <thead>
      <tr>
        <th scope="col">{{ tr('วัน / คาบ', 'Day / Period') }}</th>
        <th v-for="(period, index) in periods" :key="period" scope="col">
          {{ periodsOnly ? `${tr('คาบ', 'P')} ${period}` : period }}<span v-if="!periodsOnly" class="grid-time">{{ times[index] }}</span>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="{ day, label, blocks } in timetable" :key="day">
        <th scope="row">{{ label }}</th>
        <td
          v-for="block in blocks"
          :key="block.period"
          :colspan="block.span"
          :data-cell-day="block.day"
          :data-cell-period="block.period"
          :data-cell-end-period="block.endPeriod"
          :data-block-id="block.eventId"
          :class="cellClasses(block)"
          :title="blockedReasonFor(block) || (isValidEmptyCell(block) ? tr('วางหรือคลิกเพื่อย้ายคาบมาช่องนี้', 'Drop or click to move lesson here') : undefined)"
          @click="onEmptyCellClick(block)"
          @pointerenter="onEmptyCellHover(block)"
          @pointerleave="onEmptyCellHover(null)"
        >
          <span v-if="!periodsOnly && block.time" class="grid-time">{{ block.time }}</span>
          <span v-if="leaderMeeting && day === 'Tue' && block.period === 8" class="grid-time">{{ tr('B · เวลาประชุมครูหัวหน้า', 'B · Leader meeting') }}</span>
          <span v-if="block.period === 5">{{ tr('พัก', 'Break') }}</span>
          <div
            v-for="(lesson, index) in block.lessons"
            :key="lesson.event_id || index"
            class="grid-lesson"
            :class="lessonClasses(lesson, block)"
            :style="cellStyle(lesson.subject_id)"
            role="button"
            tabindex="0"
            :aria-label="`${lesson.subject_id} ${names[lesson.subject_id] ?? ''} ${tr('คาบ', 'P')}${block.period}${block.span > 1 ? `–${block.endPeriod}` : ''}`"
            @pointerdown="onLessonPointerDown($event, lesson, block)"
            @click.stop="onLessonClick(lesson, block)"
            @keydown.enter.prevent="onLessonClick(lesson, block)"
            @keydown.space.prevent="onLessonClick(lesson, block)"
          >
            <strong>{{ lesson.subject_id }}</strong>
            <span v-for="label in ruleLabels?.get(lesson)" :key="label" class="rounded border border-current px-1 font-semibold">{{ label }}</span>
            <span v-if="names[lesson.subject_id]" class="block">{{ names[lesson.subject_id] }}</span>
            <span v-if="mode !== 'group'" class="block">{{ lesson.group_id }}</span>
            <span class="block">{{ teachers[lesson.teacher_id] || '—' }}</span>
            <span class="block">{{ lesson.room_id || '—' }}</span>
          </div>
          <span v-if="isValidEmptyCell(block)" class="grid-slot-badge grid-slot-badge-ok" aria-hidden="true">{{ tr('ว่าง', 'Free') }}</span>
          <button v-else-if="blockedReasonFor(block)" type="button" class="grid-slot-badge grid-slot-badge-no"
            :aria-label="blockedReasonFor(block)" @click.stop="onEmptyCellClick(block)">
            {{ conflictLabel(blockedReasonFor(block)) }}
          </button>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style>
.timetable-grid { width: 100%; min-width: 900px; table-layout: fixed; border-collapse: collapse; background: #fff; font-family: var(--font-table); font-size: .875rem; }
.timetable-grid th, .timetable-grid td { border: 1px solid #cbd5e1; padding: .35rem; overflow-wrap: anywhere; position: relative; }
.timetable-grid thead th, .timetable-grid tbody th, .grid-break { background: #f1f5f9; }
.timetable-grid td { height: 5rem; vertical-align: middle; text-align: center; padding: 0; }
.grid-time { display: block; font-size: .75rem; font-weight: normal; }
.grid-break { text-align: center; }
.grid-lesson { box-sizing: border-box; width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: .25rem; border-radius: 0; line-height: 1.35; font-size: .75rem; transition: box-shadow .15s, opacity .15s; }
.timetable-grid td:has(.grid-lesson ~ .grid-lesson) .grid-lesson, .timetable-grid td:has(> .grid-time) .grid-lesson { height: auto; }
.grid-lesson-muted { opacity: .48; }
.grid-lesson-interactive { cursor: pointer; }
.grid-lesson-draggable { cursor: grab; user-select: none; }
.grid-lesson-touch-drag { touch-action: none; }
.timetable-dragging, .timetable-dragging .grid-lesson-draggable { cursor: grabbing; user-select: none; }
.grid-lesson-active { outline: 2px solid #047857; outline-offset: 2px; }
.grid-lesson-dragging { opacity: .45; outline: 2px dashed #047857; outline-offset: 1px; }
.grid-lesson-swap-target { outline: 2px solid #0284c7; outline-offset: 2px; box-shadow: 0 0 0 3px rgb(14 165 233 / .2); }
.grid-slot-valid { background: #ecfdf5 !important; cursor: pointer; box-shadow: inset 0 0 0 2px #10b981; }
.grid-slot-valid:hover, .grid-slot-hover { background: #d1fae5 !important; box-shadow: inset 0 0 0 2.5px #047857; }
.grid-slot-blocked { background: #fef2f2 !important; cursor: not-allowed; }
.grid-slot-badge { display: inline-flex; align-items: center; justify-content: center; font-size: .7rem; font-weight: 700; border-radius: 999px; padding: .05rem .4rem; margin-top: .25rem; }
.grid-slot-badge-ok { background: #d1fae5; color: #065f46; }
.grid-slot-badge-no { background: #fee2e2; color: #b91c1c; }
.timetable-formal { color: #111; }
.timetable-formal th, .timetable-formal td { border-color: #555; }
.timetable-formal thead th, .timetable-formal tbody th, .timetable-formal .grid-break { background: #fff; }
</style>
