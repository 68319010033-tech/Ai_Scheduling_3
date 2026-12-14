<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeftRight, CalendarDays, Merge, Move, Split, Undo2, UserCheck, X } from 'lucide-vue-next'
import TimetableGrid from '../components/TimetableGrid.vue'
import { buildAdvisorList, getModes, groupAdvisorInfo, KEY, timetableNames } from '../lib/timetableSections'
import { useDataset } from '../stores/dataset'
import { downloadBlob } from '../lib/csv'
import SavedSchedules from '../components/SavedSchedules.vue'
import { lang, ruleTitle, tr } from '../lib/preferences'
import {
  editSchedule,
  fetchAvailableSlots,
  fetchSchedule,
  inputTables,
  saveScheduleResult,
  scheduleResult,
  scheduleStorageError,
  undoScheduleEdit,
} from '../lib/scheduleResult'
import {
  dayLabel,
  dayLongLabel,
  explainBlockedSlot,
  findMergeableBlocks,
  formatPeriods,
  pickRoomForDestination,
  resolveDestinationAtCell,
} from '../lib/scheduleEditHelper'

const route = useRoute()
const router = useRouter()
const store = useDataset()
const mode = ref('group') // group | teacher | room
const selected = ref('')
const advisorFilter = ref('')
const error = ref('')
const query = ref('')
const loading = ref(false)
const formal = ref(false)
const grid = ref(null)
const savingImage = ref(false)
const imageError = ref('')

// สถานะการแก้ไขตารางด้วยมือ (ลากวาง / แตะย้าย / แยก-รวม / ย้อนกลับ)
const editMode = ref(false)
const activeBlockId = ref('')
const draggingBlockId = ref('')
const dragPos = ref({ x: 0, y: 0 })
const hoverDest = ref(null)
const hoverSwapBlockId = ref('')
const destinations = ref([])
const loadingDestinations = ref(false)
const preferredRoomId = ref('')
const mutating = ref(false)
const editNotice = ref('')
const editError = ref('')
const blockedMessage = ref('')

// หน้าต่างรายละเอียดคาบเรียน
const detailDialog = ref(null)
const detailCloseBtn = ref(null)
const detailTarget = ref(null) // { lesson, blockId, block }
const detailError = ref('')

let destinationsController = null
let pendingDestinationsPromise = null
let loadedForBlockId = ''

const rows = computed(() => scheduleResult.value?.rows ?? [])
const events = computed(() => scheduleResult.value?.events ?? [])
const scheduleId = computed(() => scheduleResult.value?.id ?? '')
const canEdit = computed(() => Boolean(scheduleId.value && events.value.length))
const canUndo = computed(() => Boolean(canEdit.value && scheduleResult.value?.canUndo))
const undoDepth = computed(() => Number(scheduleResult.value?.undoDepth ?? 0))

const eventById = computed(() => new Map(events.value.map((ev) => [String(ev.event_id), ev])))
const activeBlock = computed(() => (activeBlockId.value ? eventById.value.get(activeBlockId.value) ?? null : null))
const draggingBlock = computed(() => (draggingBlockId.value ? eventById.value.get(draggingBlockId.value) ?? null : null))

const tables = computed(() => scheduleResult.value?.displayTables ?? scheduleResult.value?.tables ?? inputTables(store))
const T = (t) => tables.value[t] ?? []
const slots = computed(() => T('timeslot'))
const rulesMap = computed(() => scheduleResult.value?.rules ?? {})

const entityMap = computed(() => ({
  group: new Map(T('student_group').map((r) => [String(r.group_id), r])),
  teacher: new Map(T('teacher').map((r) => [String(r.teacher_id), r])),
  room: new Map(T('room').map((r) => [String(r.room_id), r])),
  subject: new Map(T('subject').map((r) => [String(r.subject_id), r])),
  slot: new Map(T('timeslot').map((r) => [String(r.timeslot_id), r])),
}))

const modesList = computed(() => {
  void lang.value
  return getModes()
})
const nameOf = computed(() => timetableNames(tables.value))
const advisorList = computed(() => buildAdvisorList(tables.value, rows.value))
const activeAdvisorGroups = computed(() => {
  if (!advisorFilter.value) return null
  const found = advisorList.value.find((a) => a.advisor_id === advisorFilter.value)
  return new Set(found?.group_ids ?? [])
})
const currentGroupAdvisor = computed(() =>
  mode.value === 'group' && selected.value ? groupAdvisorInfo(tables.value, selected.value, rows.value) : null
)
const currentTeacherAdvisedGroups = computed(() => {
  if (mode.value !== 'teacher' || !selected.value) return []
  const adv = advisorList.value.find((a) => a.advisor_id === selected.value)
  return (adv?.group_ids ?? []).map((gid) => [gid, nameOf.value.group[gid] ?? ''].filter(Boolean).join(' · '))
})
const activeCustomConstraints = computed(() =>
  (scheduleResult.value?.customConstraints ?? []).filter((c) => c && c.enabled !== false)
)
const scheduleSeed = computed(() => scheduleResult.value?.seed)
const scheduleSeedMode = computed(() => scheduleResult.value?.seedMode || 'fixed')
const selectedRows = computed(() => rows.value.filter((row) => row[KEY[mode.value]] === selected.value))

const filters = ref([])
const enabledRules = computed(() => {
  void lang.value
  return ['A', 'B', 'C', 'D', 'E']
    .filter((code) => rulesMap.value[code])
    .map((code) => [code, ruleTitle(code)])
})
watch(scheduleId, () => { filters.value = []; advisorFilter.value = '' })
function rowMatchesRule(row, code) {
  const subject = entityMap.value.subject.get(String(row.subject_id))
  const room = entityMap.value.room.get(String(row.room_id))
  const special = ['HR01', 'ACT01'].includes(row.subject_id)
  if (code === 'A') return !special && Boolean(room)
  if (code === 'B') return entityMap.value.teacher.get(String(row.teacher_id))?.role === 'Leader'
  if (code === 'C') return row.subject_id === 'HR01'
  if (code === 'D') return row.subject_id === 'ACT01'
  if (code === 'E') return row.subject_id !== 'ACT01' && Number(subject?.practice) > 0
  return false
}
const displayedRows = computed(() => {
  if (!filters.value.length) return selectedRows.value
  return selectedRows.value.filter((row) => filters.value.some((code) => rowMatchesRule(row, code)))
})
const matchingPeriods = computed(() => displayedRows.value.length)

const options = computed(() => {
  const names = nameOf.value[mode.value]
  const q = query.value.trim().toLocaleLowerCase('th')
  return [...new Set([...Object.keys(names), ...rows.value.map((r) => r[KEY[mode.value]])])]
    .filter((id) => {
      if (!id) return false
      if (mode.value === 'group' && activeAdvisorGroups.value && !activeAdvisorGroups.value.has(id)) return false
      const advLabel = mode.value === 'group' ? (groupAdvisorInfo(tables.value, id, rows.value)?.label ?? '') : ''
      return `${id} ${names[id] ?? ''} ${advLabel}`.toLocaleLowerCase('th').includes(q)
    })
    .sort()
})
watch(mode, () => { query.value = ''; if (mode.value !== 'group') advisorFilter.value = ''; clearSelection() })
watch(selected, () => { clearSelection() })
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

// คำนวณช่องสีเขียว, ช่องไฮไลต์ขณะชี้ และเหตุผลของช่องที่วางไม่ได้
const allMovableDestinations = computed(() => destinations.value.filter((d) => !d.isCurrent))
const movableDestinations = computed(() =>
  allMovableDestinations.value.filter((d) =>
    !preferredRoomId.value || (d.availableRooms ?? []).some((r) => String(r.room_id) === String(preferredRoomId.value))
  )
)

const validCells = computed(() => {
  const set = new Set()
  if (!activeBlockId.value || loadingDestinations.value) return set
  for (const dest of movableDestinations.value) {
    for (const p of dest.periods ?? []) set.add(`${dest.day}|${Number(p)}`)
  }
  return set
})

const hoverCells = computed(() => {
  const set = new Set()
  if (!hoverDest.value) return set
  for (const p of hoverDest.value.periods ?? []) set.add(`${hoverDest.value.day}|${Number(p)}`)
  return set
})

const roomOptionsForActive = computed(() => {
  const map = new Map()
  for (const dest of allMovableDestinations.value) {
    for (const rm of dest.availableRooms ?? []) {
      if (!map.has(rm.room_id)) map.set(rm.room_id, rm)
    }
  }
  return [...map.values()]
})

const blockedReasons = computed(() => {
  void lang.value
  const reasons = {}
  if (!activeBlock.value || loadingDestinations.value) return reasons
  const occupied = new Set()
  for (const r of selectedRows.value) {
    const ts = entityMap.value.slot.get(String(r.timeslot_id))
    if (ts) occupied.add(`${ts.day}|${Number(ts.period)}`)
  }
  const anyRoomValid = new Set()
  if (preferredRoomId.value) {
    for (const dest of allMovableDestinations.value) {
      for (const p of dest.periods ?? []) anyRoomValid.add(`${dest.day}|${Number(p)}`)
    }
  }
  for (const ts of slots.value) {
    const p = Number(ts.period)
    if (p === 5) continue
    const key = `${ts.day}|${p}`
    if (occupied.has(key) || validCells.value.has(key)) continue
    if (preferredRoomId.value && anyRoomValid.has(key)) {
      reasons[key] = tr(
        `ห้อง ${preferredRoomId.value} ไม่ว่างตลอดช่วงเวลานี้ (เลือก “ห้องอัตโนมัติ” เพื่อวางในห้องว่างอื่นได้)`,
        `Room ${preferredRoomId.value} is not free across this window (switch room to “Auto” to use another free room)`
      )
      continue
    }
    reasons[key] = explainBlockedSlot({
      block: activeBlock.value,
      day: ts.day,
      period: p,
      rows: rows.value,
      tables: tables.value,
      rules: rulesMap.value,
    })
  }
  return reasons
})

function clearSelection() {
  destinationsController?.abort()
  destinationsController = null
  pendingDestinationsPromise = null
  loadedForBlockId = ''
  activeBlockId.value = ''
  draggingBlockId.value = ''
  hoverDest.value = null
  hoverSwapBlockId.value = ''
  destinations.value = []
  loadingDestinations.value = false
  preferredRoomId.value = ''
  blockedMessage.value = ''
}

async function loadDestinations(blockId, roomFilter = '') {
  if (!scheduleId.value || !blockId) return []
  if (loadedForBlockId === `${blockId}|${roomFilter}` && destinations.value.length) return destinations.value
  destinationsController?.abort()
  const controller = new AbortController()
  destinationsController = controller
  loadingDestinations.value = true
  editError.value = ''
  blockedMessage.value = ''
  const request = fetchAvailableSlots(
    scheduleId.value,
    roomFilter ? { blockId, roomId: roomFilter } : { blockId },
    { signal: controller.signal }
  )
    .then((data) => {
      if (controller.signal.aborted) return []
      destinations.value = Array.isArray(data.destinations) ? data.destinations : []
      loadedForBlockId = `${blockId}|${roomFilter}`
      if (data.notice) blockedMessage.value = data.notice
      return destinations.value
    })
    .catch((cause) => {
      if (controller.signal.aborted) return []
      destinations.value = []
      editError.value = `${tr('ค้นหาช่องว่างไม่ได้', 'Could not find available slots')} · ${cause.message}`
      return []
    })
    .finally(() => {
      if (!controller.signal.aborted) loadingDestinations.value = false
    })
  pendingDestinationsPromise = request
  return request
}

function applyServerMutation(updated, fallbackNotice = '') {
  const current = scheduleResult.value
  if (!current) return
  saveScheduleResult({
    ...current,
    rows: updated.rows,
    events: updated.events,
    validation: updated.validation ?? current.validation,
    canUndo: updated.canUndo,
    undoDepth: updated.undoDepth,
    notices: updated.notices ?? current.notices,
  })
  clearSelection()
  editError.value = ''
  const noticeText = lang.value === 'en' && fallbackNotice
    ? fallbackNotice
    : (updated.notices?.length ? updated.notices.join(' · ') : fallbackNotice)
  editNotice.value = noticeText
}

async function commitMove(blockId, dest, customRoomId = '') {
  if (!scheduleId.value || mutating.value) return false
  mutating.value = true
  editError.value = ''
  blockedMessage.value = ''
  try {
    const roomId = customRoomId || pickRoomForDestination(dest, {
      mode: mode.value,
      selectedEntity: selected.value,
      preferredRoomId: preferredRoomId.value,
    })
    const updated = await editSchedule(scheduleId.value, {
      action: 'move',
      blockId,
      timeslotIds: dest.timeslot_ids,
      roomId,
      requireValid: true,
      dryRun: false,
    })
    applyServerMutation(
      updated,
      tr(
        'ย้ายคาบเรียนเรียบร้อยแล้ว',
        `Moved lesson to ${dayLabel(dest.day)} P${formatPeriods(dest.periods)} (${roomId})`
      )
    )
    return true
  } catch (cause) {
    editError.value = cause.message || tr('ย้ายคาบเรียนไม่สำเร็จ', 'Failed to move lesson')
    return false
  } finally {
    mutating.value = false
  }
}

async function commitSwap(blockIdA, blockIdB) {
  if (!scheduleId.value || mutating.value) return false
  mutating.value = true
  editError.value = ''
  blockedMessage.value = ''
  try {
    const updated = await editSchedule(scheduleId.value, {
      action: 'swap',
      blockIdA,
      blockIdB,
      requireValid: true,
      dryRun: false,
    })
    applyServerMutation(updated, tr('สลับคาบเรียนเรียบร้อยแล้ว', 'Swapped lessons'))
    return true
  } catch (cause) {
    editError.value = cause.message || tr('ไม่สามารถสลับคาบเรียนคู่นี้ได้', 'Could not swap these lessons')
    return false
  } finally {
    mutating.value = false
  }
}

async function undoEdit() {
  if (!canUndo.value || mutating.value) return
  mutating.value = true
  editError.value = ''
  blockedMessage.value = ''
  try {
    const updated = await undoScheduleEdit(scheduleId.value)
    applyServerMutation(updated, tr('ย้อนกลับการแก้ไขล่าสุดแล้ว', 'Undid last edit'))
  } catch (cause) {
    editError.value = `${tr('ย้อนกลับไม่ได้', 'Could not undo')} · ${cause.message}`
  } finally {
    mutating.value = false
  }
}

// จัดการ Drag & Drop จาก TimetableGrid
function onDragStart({ blockId, x, y }) {
  if (!canEdit.value || mutating.value) return
  activeBlockId.value = blockId
  draggingBlockId.value = blockId
  dragPos.value = { x, y }
  hoverDest.value = null
  hoverSwapBlockId.value = ''
  editNotice.value = ''
  editError.value = ''
  blockedMessage.value = ''
  loadDestinations(blockId)
}

function onDragMove({ x, y, day, period, targetBlockId }) {
  dragPos.value = { x, y }
  if (!day || !period || period === 5) {
    hoverDest.value = null
    hoverSwapBlockId.value = ''
    return
  }
  const dest = resolveDestinationAtCell(movableDestinations.value, day, period)
  if (dest) {
    hoverDest.value = dest
    hoverSwapBlockId.value = ''
    return
  }
  hoverDest.value = null
  const dragged = draggingBlock.value
  const target = targetBlockId ? eventById.value.get(targetBlockId) : null
  if (dragged && target && targetBlockId !== dragged.event_id && Number(target.length) === Number(dragged.length)) {
    hoverSwapBlockId.value = targetBlockId
  } else {
    hoverSwapBlockId.value = ''
  }
}

async function onDragEnd({ blockId, day, period, targetBlockId }) {
  const dragged = eventById.value.get(blockId)
  draggingBlockId.value = ''
  hoverDest.value = null
  hoverSwapBlockId.value = ''

  if (!day || !period || period === 5) {
    if (!editMode.value) clearSelection()
    return
  }

  if (loadingDestinations.value && pendingDestinationsPromise) {
    await pendingDestinationsPromise
  }

  const dest = resolveDestinationAtCell(movableDestinations.value, day, period)
  if (dest) {
    await commitMove(blockId, dest)
    return
  }

  const target = targetBlockId ? eventById.value.get(targetBlockId) : null
  if (dragged && target && targetBlockId !== blockId) {
    if (Number(target.length) === Number(dragged.length)) {
      await commitSwap(blockId, targetBlockId)
    } else {
      editError.value = tr(
        `ไม่สามารถสลับคาบที่มีความยาวไม่เท่ากัน (${dragged.length} คาบ กับ ${target.length} คาบ)`,
        `Cannot swap blocks of different lengths (${dragged.length} vs ${target.length} periods)`
      )
      if (!editMode.value) clearSelection()
    }
    return
  }

  if (dragged && (dragged.day === day && (dragged.periods ?? []).includes(Number(period)))) {
    if (!editMode.value) clearSelection()
    return
  }

  if (dragged) {
    blockedMessage.value = explainBlockedSlot({
      block: dragged,
      day,
      period,
      rows: rows.value,
      tables: tables.value,
      rules: rulesMap.value,
    })
  }
  if (!editMode.value) {
    activeBlockId.value = ''
    destinations.value = []
    loadedForBlockId = ''
  }
}

function onDragCancel() {
  draggingBlockId.value = ''
  hoverDest.value = null
  hoverSwapBlockId.value = ''
  if (!editMode.value) clearSelection()
}

// จัดการคลิก/แตะบนคาบเรียน และคลิกช่องว่างในโหมดย้ายคาบ
async function onLessonClick({ lesson, blockId, block }) {
  if (mutating.value) return
  if (editMode.value && canEdit.value && blockId) {
    if (activeBlockId.value === blockId) {
      clearSelection()
      return
    }
    preferredRoomId.value = ''
    activeBlockId.value = blockId
    editNotice.value = ''
    await loadDestinations(blockId)
    return
  }
  openDetailDialog({ lesson, blockId, block })
}

async function onCellClick({ day, period }) {
  if (!canEdit.value || !activeBlockId.value || mutating.value) return
  if (loadingDestinations.value && pendingDestinationsPromise) await pendingDestinationsPromise
  const dest = resolveDestinationAtCell(movableDestinations.value, day, period)
  if (dest) {
    await commitMove(activeBlockId.value, dest)
    return
  }
  const reason = blockedReasons.value[`${day}|${period}`] || explainBlockedSlot({
    block: activeBlock.value,
    day,
    period,
    rows: rows.value,
    tables: tables.value,
    rules: rulesMap.value,
  })
  blockedMessage.value = reason
}

function onCellHover({ day, period }) {
  if (!activeBlockId.value || draggingBlockId.value || !day || !period) {
    hoverDest.value = null
    return
  }
  hoverDest.value = resolveDestinationAtCell(movableDestinations.value, day, period)
}

function toggleEditMode() {
  editMode.value = !editMode.value
  if (!editMode.value) clearSelection()
}

// หน้าต่างรายละเอียดคาบเรียน + แยกคาบ
const detailBlock = computed(() => {
  const id = detailTarget.value?.blockId
  return id ? eventById.value.get(id) ?? null : null
})

const detailInfo = computed(() => {
  const lesson = detailTarget.value?.lesson
  if (!lesson) return null
  const ev = detailBlock.value
  const subject = entityMap.value.subject.get(String(lesson.subject_id))
  const group = entityMap.value.group.get(String(lesson.group_id))
  const teacher = entityMap.value.teacher.get(String(lesson.teacher_id))
  const room = entityMap.value.room.get(String(lesson.room_id))
  const slotIds = ev?.timeslot_ids?.length ? ev.timeslot_ids : [lesson.timeslot_id]
  const slotObjs = slotIds.map((id) => entityMap.value.slot.get(String(id))).filter(Boolean)
  const day = ev?.day ?? slotObjs[0]?.day ?? detailTarget.value?.block?.day ?? ''
  const periods = ev?.periods?.length ? ev.periods : slotObjs.map((s) => Number(s.period))
  const start = slotObjs[0]?.start ?? ''
  const end = slotObjs[slotObjs.length - 1]?.end ?? ''
  return {
    lesson,
    eventId: ev?.event_id ?? '',
    subjectId: lesson.subject_id,
    subjectName: subject?.subject_name ?? '',
    theory: subject?.theory,
    practice: subject?.practice,
    credit: subject?.credit,
    groupId: lesson.group_id,
    groupName: group?.group_name ?? '',
    advisorLabel: groupAdvisorInfo(tables.value, lesson.group_id, rows.value)?.label ?? '',
    studentCount: group?.student_count,
    teacherId: lesson.teacher_id,
    teacherName: teacher?.teacher_name ?? '',
    teacherRole: teacher?.role ?? '',
    roomId: lesson.room_id,
    roomName: room?.room_name ?? '',
    roomType: room?.room_type ?? '',
    roomCapacity: room?.capacity,
    day,
    periods,
    start,
    end,
    length: ev?.length ?? periods.length ?? 1,
    timeslotIds: slotIds,
  }
})

const splitOptions = computed(() => {
  const len = Number(detailInfo.value?.length ?? 0)
  if (!canEdit.value || !detailBlock.value || len < 2) return []
  return Array.from({ length: len - 1 }, (_, i) => ({
    splitAt: i + 1,
    label: `${i + 1} + ${len - i - 1} ${tr('คาบ', 'periods')}`,
  }))
})

const mergePairs = computed(() => {
  if (!canEdit.value) return []
  const visible = new Set(selectedRows.value.map((row) => String(row.event_id)))
  return events.value.filter((block) => visible.has(String(block.event_id))).flatMap((block) =>
    findMergeableBlocks(events.value, block)
      .filter((other) => Number(other.periods[0]) > Number(block.periods[0]))
      .map((other) => ({ block, other }))
  )
})

async function openDetailDialog(target) {
  detailTarget.value = target
  detailError.value = ''
  await nextTick()
  if (detailDialog.value && !detailDialog.value.open) detailDialog.value.showModal()
  detailCloseBtn.value?.focus()
}

function closeDetailDialog() {
  if (detailDialog.value?.open) detailDialog.value.close()
  detailTarget.value = null
  detailError.value = ''
}

function onDetailBackdropClick(e) {
  if (e.target === detailDialog.value) closeDetailDialog()
}

async function splitDetailBlock(splitAt) {
  const blockId = detailBlock.value?.event_id
  if (!blockId || mutating.value) return
  mutating.value = true
  detailError.value = ''
  try {
    const updated = await editSchedule(scheduleId.value, {
      action: 'split',
      blockId,
      splitAt,
      requireValid: true,
      dryRun: false,
    })
    applyServerMutation(updated, tr('แยกคาบเรียนเรียบร้อยแล้ว', 'Split lesson block'))
    closeDetailDialog()
  } catch (cause) {
    detailError.value = cause.message || tr('แยกคาบเรียนไม่สำเร็จ', 'Failed to split lesson block')
  } finally {
    mutating.value = false
  }
}

async function mergeWithBlock(block, otherBlock) {
  const blockId = block.event_id
  if (!blockId || !otherBlock?.event_id || mutating.value) return
  mutating.value = true
  editError.value = ''
  try {
    const updated = await editSchedule(scheduleId.value, {
      action: 'merge',
      blockIdA: blockId,
      blockIdB: otherBlock.event_id,
      roomId: block.room_id,
      requireValid: true,
      dryRun: false,
    })
    applyServerMutation(updated, tr('รวมคาบเรียนเรียบร้อยแล้ว', 'Merged lesson blocks'))
  } catch (cause) {
    editError.value = cause.message || tr('รวมคาบเรียนไม่สำเร็จ', 'Failed to merge lesson blocks')
  } finally {
    mutating.value = false
  }
}

// ส่งออก PNG (ล้างไฮไลต์และบังคับพื้นขาวเสมอก่อนจับภาพ)
async function saveImage() {
  const table = grid.value?.querySelector('table')
  if (!table || savingImage.value) return
  clearSelection()
  savingImage.value = true
  imageError.value = ''
  await nextTick()
  const id = selected.value.replace(/[^\p{L}\p{N}._-]/gu, '_')
  const filename = `timetable-${mode.value}-${id}.png`
  try {
    const { toBlob } = await import('html-to-image')
    await document.fonts?.ready
    const blob = await toBlob(table, { backgroundColor: '#fff', pixelRatio: 2 })
    if (!blob) throw new Error(tr('สร้างรูปภาพไม่สำเร็จ', 'Failed to render image'))
    downloadBlob(filename, blob)
  } catch (cause) {
    imageError.value = `${tr('ดาวน์โหลด PNG ไม่สำเร็จ', 'PNG download failed')} · ${cause.message}`
  } finally {
    savingImage.value = false
  }
}

// ซิงก์ scheduleId ใน URL เพื่อรีเฟรชแล้วกลับมาตารางเดิมได้เสมอ
watch(scheduleId, (id) => {
  if (id && !route.query.scheduleId) {
    const query = { ...route.query, scheduleId: id }
    if (scheduleResult.value?.source === 'saved') query.saved = '1'
    router.replace({ query })
  }
}, { immediate: true })

watch(() => [route.query.scheduleId, route.query.saved], async ([id, saved], _, onCleanup) => {
  loading.value = false
  error.value = ''
  if (typeof id !== 'string' || !id) return
  const fromSaved = saved === '1'
  if (!fromSaved && !store.allFilesReady) {
    const query = { ...route.query }
    delete query.scheduleId
    delete query.saved
    router.replace({ query })
    return
  }
  if (id === scheduleResult.value?.id && scheduleResult.value?.events?.length) {
    if (fromSaved && scheduleResult.value.source !== 'saved') {
      saveScheduleResult({ ...scheduleResult.value, source: 'saved' })
    }
    return
  }
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  loading.value = true
  try {
    const result = await fetchSchedule(id, { signal: controller.signal })
    if (!controller.signal.aborted) {
      saveScheduleResult({
        ...result,
        id,
        name: result.name || `${tr('ตาราง', 'Schedule')} ${id}`,
        source: fromSaved ? 'saved' : 'generated',
      })
    }
  } catch (e) {
    if (!controller.signal.aborted) error.value = `${tr('โหลดตารางไม่สำเร็จ', 'Failed to load timetable')} · ${e.message}`
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}, { immediate: true })

onBeforeUnmount(() => destinationsController?.abort())
</script>

<template>
  <div class="workspace">
  <WorkflowHeader
    :title="tr('ตารางเรียน', 'Timetable')"
    :description="tr('สำรวจผลลัพธ์ตามกลุ่มเรียน ครู หรือห้อง พร้อมส่งออกตารางสำหรับใช้งานจริง', 'Inspect schedules by class group, teacher, or room, drag to edit, and export ready-to-use files.')"
  />

  <SavedSchedules />
  <section v-if="loading || error || scheduleStorageError" class="card flex flex-wrap items-center gap-3">
    <span v-if="loading" role="status">{{ tr('กำลังโหลดตาราง…', 'Loading timetable…') }}</span>

    <ActionModal v-if="error" error @close="error = ''">{{ error }}</ActionModal>
    <p v-if="scheduleStorageError" class="w-full text-sm text-amber-700" role="status">{{ tr('เบราว์เซอร์เก็บผลตารางไม่ได้ กรุณาส่งออกไฟล์ก่อนรีเฟรช', 'Browser storage is unavailable. Export your files before refreshing.') }}</p>
  </section>
  <section v-if="!rows.length && !loading" class="empty-state">
    <span class="icon-tile !size-16"><CalendarDays class="size-8" /></span>
    <h2 class="mt-4 text-xl font-bold">{{ !store.allFilesReady ? tr('กรุณาอัปโหลดไฟล์ข้อมูลก่อน', 'Upload Input Files First') : !store.ready ? tr('กรุณาตรวจสอบข้อมูลก่อนจัดตาราง', 'Validate Dataset First') : tr('ยังไม่มีผลตารางเรียน', 'No Timetable Yet') }}</h2>
    <p class="mx-auto mt-2 max-w-md text-sm text-slate-500">
      {{ !store.allFilesReady
        ? tr(`นำเข้าแล้ว ${store.summary.filesReady}/7 ไฟล์ กรุณาอัปโหลดไฟล์ CSV ให้ครบก่อนจัดตาราง หรือเปิดตารางที่บันทึกไว้ด้านบน`, `${store.summary.filesReady}/7 files uploaded. Upload all 7 CSV files first, or open a saved schedule above.`)
        : !store.ready
          ? tr(`พบข้อผิดพลาด ${store.errors.length} รายการ กรุณาแก้ไขก่อนจัดตาราง หรือเปิดตารางที่บันทึกไว้ด้านบน`, `${store.errors.length} error(s) found. Fix validation issues first, or open a saved schedule above.`)
          : tr('เริ่มจัดตารางจากชุดข้อมูลที่ผ่านการตรวจสอบ หรือเปิดตารางที่บันทึกไว้ด้านบน', 'Generate a timetable from your validated dataset or open a saved schedule above.') }}
    </p>
    <RouterLink :to="!store.allFilesReady ? '/upload' : !store.ready ? '/validate' : '/generate'" class="btn mt-5">
      {{ !store.allFilesReady ? tr('ไปอัปโหลดไฟล์', 'Go to Upload') : !store.ready ? tr('ไปตรวจสอบข้อมูล', 'Go to Validation') : tr('ไปจัดตาราง', 'Go to Generate') }}
    </RouterLink>
  </section>

  <template v-if="rows.length && !loading">
    <p v-if="!slots.length" class="mt-3 text-amber-700">{{ tr('นำเข้าไฟล์ช่วงเวลาเพื่อแสดงตารางและคำนวณตัวชี้วัด', 'Import timeslot.csv to display the grid and calculate utilization metrics.') }}</p>
    <section class="card mt-4">
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 class="text-lg font-bold">{{ tr('เลือกมุมมองตาราง', 'Timetable View') }}</h2>
      <div role="group" :aria-label="tr('รูปแบบตาราง', 'Timetable style')" class="inline-flex gap-1 rounded-xl border border-primary-700 bg-white p-1">
        <button
          v-for="style in [{ mono: false, label: tr('ตารางสีสัน', 'Colorful') }, { mono: true, label: tr('ตารางขาวดำ', 'Formal B&W') }]"
          :key="String(style.mono)"
          type="button"
          class="rounded-lg px-4 py-2 font-bold"
          :class="formal === style.mono ? 'bg-primary-700 text-white' : 'text-primary-900 hover:bg-primary-50'"
          :aria-pressed="formal === style.mono"
          :disabled="savingImage"
          @click="formal = style.mono"
        >
          {{ style.label }}
        </button>
      </div>
    </div>
    <div class="flex flex-wrap gap-2">
      <button v-for="[key, label] in modesList" :key="key" class="rounded-lg px-4 py-2" :aria-pressed="mode === key" :class="mode === key ? 'bg-primary-700 text-white' : 'bg-white hover:bg-slate-100'" @click="mode = key">{{ label }}</button>
      <select
        v-if="mode === 'group' && advisorList.length"
        v-model="advisorFilter"
        class="max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        :aria-label="tr('กรองตามครูที่ปรึกษา', 'Filter by advisor')"
      >
        <option value="">{{ tr('ครูที่ปรึกษาทั้งหมด', 'All advisors') }}</option>
        <option v-for="adv in advisorList" :key="adv.advisor_id" :value="adv.advisor_id">
          {{ adv.label }} ({{ adv.group_ids.length }} {{ tr('กลุ่ม', 'groups') }})
        </option>
      </select>
      <input v-model="query" type="search" :placeholder="tr('ค้นหาจากรหัสหรือชื่อ', 'Search by ID or name')" :aria-label="tr('ค้นหาจากรหัสหรือชื่อ', 'Search by ID or name')" class="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2" />
      <select v-model="selected" :disabled="!options.length" class="max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2" :aria-label="tr('เลือกรายการ', 'Select entity')">
        <option v-if="!options.length" value="">{{ tr('ไม่พบรายการ', 'No matches') }}</option>
        <option v-for="o in options" :key="o" :value="o">{{ o }} · {{ nameOf[mode][o] ?? '' }}</option>
      </select>
    </div>
    <div v-if="currentGroupAdvisor || currentTeacherAdvisedGroups.length || scheduleSeed != null" class="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span v-if="currentGroupAdvisor" class="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 font-medium text-primary-900">
        <UserCheck class="size-4 shrink-0 text-primary-700" aria-hidden="true" />
        {{ tr('ครูที่ปรึกษา:', 'Advisor:') }} {{ currentGroupAdvisor.label }}
      </span>
      <span v-if="currentTeacherAdvisedGroups.length" class="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 font-medium text-primary-900">
        <UserCheck class="size-4 shrink-0 text-primary-700" aria-hidden="true" />
        {{ tr('ที่ปรึกษากลุ่มเรียน:', 'Advisor for:') }} {{ currentTeacherAdvisedGroups.join(', ') }}
      </span>
      <span v-if="scheduleSeed != null" class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-semibold text-slate-600">
        Seed: {{ scheduleSeed }}<span v-if="scheduleSeedMode === 'random'"> ({{ tr('สุ่ม', 'random') }})</span>
      </span>
      <button v-if="advisorFilter" type="button" class="text-xs font-semibold text-primary-700 underline" @click="advisorFilter = ''">
        {{ tr('ล้างตัวกรองครูที่ปรึกษา', 'Clear advisor filter') }}
      </button>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-2">
      <template v-if="slots.length">
        <button
          v-if="canEdit"
          type="button"
          class="btn-ghost"
          :aria-pressed="editMode"
          :class="{ '!border-primary-700 !bg-primary-50 !text-primary-900': editMode }"
          :disabled="mutating"
          @click="toggleEditMode"
        >
          <Move class="h-4 w-4" />{{ editMode ? tr('กำลังอยู่ในโหมดย้ายคาบ', 'Move Mode Active') : tr('โหมดย้ายคาบ', 'Move Mode') }}
        </button>
        <details v-if="canEdit" class="relative">
          <summary class="btn-ghost cursor-pointer"><Merge class="size-4" />{{ tr('รวมกับคาบติดกัน', 'Merge Adjacent') }}</summary>
          <div class="absolute left-0 z-10 mt-1 w-72 max-w-[80vw] rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
            <p v-if="!mergePairs.length" class="text-sm">{{ tr('ไม่มีคาบติดกันที่รวมได้ในตารางนี้', 'No mergeable adjacent blocks in this view') }}</p>
            <button v-for="{ block, other } in mergePairs" :key="block.event_id + ':' + other.event_id" type="button" class="btn-ghost mb-1 w-full" :disabled="mutating" @click="mergeWithBlock(block, other)">
              {{ block.subject_id }} · {{ dayLabel(block.day) }} · {{ tr('คาบ', 'P') }} {{ formatPeriods(block.periods) }} + {{ formatPeriods(other.periods) }}
            </button>
          </div>
        </details>
        <button
          v-if="canEdit"
          type="button"
          class="btn-ghost"
          :disabled="!canUndo || mutating"
          @click="undoEdit"
        >
          <Undo2 class="h-4 w-4" />{{ tr('ย้อนกลับ', 'Undo') }}<span v-if="undoDepth"> ({{ undoDepth }})</span>
        </button>
        <button class="btn-ghost" :disabled="savingImage || !selected" @click="saveImage">{{ savingImage ? tr('กำลังสร้างรูป…', 'Saving PNG…') : tr('ดาวน์โหลด PNG', 'Download PNG') }}</button>
      </template>
    </div>

    <div v-if="enabledRules.length" class="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
      <fieldset class="min-w-0">
        <legend class="text-sm font-semibold text-emerald-950">{{ tr('กรองคาบตามเงื่อนไขที่ใช้จัดตาราง', 'Filter lessons by enabled rules') }}</legend>
        <div class="mt-2 flex flex-wrap gap-2">
          <label v-for="[code, title] in enabledRules" :key="code" class="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm" :class="filters.includes(code) ? 'border-emerald-700 bg-emerald-100' : 'border-emerald-200 bg-white'">
            <input v-model="filters" type="checkbox" :value="code" class="accent-emerald-700" />{{ code }} · {{ title }}
          </label>
        </div>
        <p v-if="filters.length" role="status" class="mt-2 text-sm">{{ tr(`คาบที่เกี่ยวข้อง ${matchingPeriods} จาก ${selectedRows.length} คาบในมุมมองนี้`, `${matchingPeriods} of ${selectedRows.length} periods match in this view`) }}</p>
      </fieldset>
    </div>

    <div v-if="activeCustomConstraints.length" class="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm">
      <p class="font-semibold text-slate-800">{{ tr(`เงื่อนไขเพิ่มเติมที่กำหนดเอง (${activeCustomConstraints.length} ข้อ)`, `Active Custom Constraints (${activeCustomConstraints.length})`) }}</p>
      <ul class="mt-1.5 flex flex-wrap gap-1.5">
        <li v-for="c in activeCustomConstraints" :key="c.id || c.label" class="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700">
          {{ c.label }}
        </li>
      </ul>
    </div>

    <div v-if="canEdit && editMode && !activeBlock" class="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-primary-900" role="status">
      {{ tr('แตะเลือกคาบเรียนที่ต้องการย้าย แล้วแตะช่องสีเขียวเพื่อวาง (หรือลากคาบไปวางได้ทันที)', 'Tap a lesson to select it, then tap a green destination slot (or drag directly).') }}
    </div>

    <div v-if="activeBlock && !draggingBlock" class="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm" aria-live="polite">
      <div>
        <p class="font-semibold text-primary-900">
          {{ tr('กำลังเลือกย้าย:', 'Selected to move:') }} {{ activeBlock.subject_id }} · {{ nameOf.subject[activeBlock.subject_id] ?? '' }} ({{ activeBlock.group_id }}, {{ activeBlock.length }} {{ tr('คาบ', 'periods') }})
        </p>
        <p class="text-slate-700">
          <span v-if="loadingDestinations">{{ tr('กำลังตรวจสอบช่องว่างที่ย้ายลงได้…', 'Checking valid destinations…') }}</span>
          <span v-else-if="movableDestinations.length">{{ tr(`พบช่องว่างที่ย้ายลงได้ ${movableDestinations.length} ตำแหน่ง — คลิกช่องสีเขียวเพื่อย้าย หรือคลิกช่องสีแดงเพื่อดูเหตุผล`, `${movableDestinations.length} valid destination(s) found — click a green slot to move or a red slot for conflict details`) }}</span>
          <span v-else>{{ tr('ไม่พบช่องว่างอื่นที่ย้ายลงได้โดยไม่ขัดเงื่อนไข (คลิกช่องสีแดงเพื่อดูสาเหตุ)', 'No other valid slots available (click a red slot to inspect the conflict)') }}</span>
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <select
          v-if="roomOptionsForActive.length > 1"
          v-model="preferredRoomId"
          :aria-label="tr('เลือกห้องปลายทาง', 'Target room')"
          class="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
        >
          <option value="">{{ tr('ห้องอัตโนมัติ (แนะนำ)', 'Auto room (recommended)') }}</option>
          <option v-for="rm in roomOptionsForActive" :key="rm.room_id" :value="rm.room_id">
            {{ rm.room_id }} · {{ rm.room_name }} ({{ rm.room_type }})
          </option>
        </select>
        <button type="button" class="btn-ghost !px-3 !py-1.5 text-sm" @click="clearSelection">{{ tr('ยกเลิกการเลือก', 'Cancel Selection') }}</button>
      </div>
    </div>

    <p v-if="mutating" class="mt-2 text-sm font-semibold text-primary-700" role="status">{{ tr('กำลังบันทึกการแก้ไขตาราง…', 'Saving timetable edit…') }}</p>
    <p v-if="editNotice" class="mt-2 flex items-center justify-between gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800" role="status">
      <span>{{ editNotice }}</span>
      <button type="button" class="rounded p-0.5 hover:bg-green-100" :aria-label="tr('ปิดข้อความแจ้งเตือน', 'Dismiss notice')" @click="editNotice = ''"><X class="h-4 w-4" /></button>
    </p>
    <p v-if="blockedMessage" class="mt-2 flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
      <span>{{ blockedMessage }}</span>
      <button type="button" class="rounded p-0.5 hover:bg-amber-100" :aria-label="tr('ปิดข้อความ', 'Dismiss message')" @click="blockedMessage = ''"><X class="h-4 w-4" /></button>
    </p>
    <ActionModal v-if="editError" error @close="editError = ''">{{ editError }}</ActionModal>
    </section>
    <ActionModal v-if="imageError" error @close="imageError = ''">{{ imageError }}</ActionModal>

    <div v-if="selected && slots.length" ref="grid" class="timetable-screen mt-4 overflow-auto border border-slate-200 bg-white" :class="{ 'capturing-png': savingImage }">
      <TimetableGrid
        :rows="displayedRows"
        :slots="slots"
        :names="nameOf.subject" :teachers="nameOf.teacher"
        :colors="hue"
        :leader-meeting="filters.includes('B') && mode === 'teacher' && entityMap.teacher.get(String(selected))?.role === 'Leader'"
        :mode="mode"
        :formal="formal"
        :editable="canEdit"
        :edit-mode="editMode"
        :active-block-id="activeBlockId"
        :dragging-block-id="draggingBlockId"
        :active-block-length="Number(activeBlock?.length ?? 0)"
        :valid-cells="validCells"
        :hover-cells="hoverCells"
        :hover-swap-block-id="hoverSwapBlockId"
        :blocked-reasons="blockedReasons"
        :loading-destinations="loadingDestinations"
        @lesson-click="onLessonClick"
        @cell-click="onCellClick"
        @cell-hover="onCellHover"
        @drag-start="onDragStart"
        @drag-move="onDragMove"
        @drag-end="onDragEnd"
        @drag-cancel="onDragCancel"
      />
    </div>

    <details v-if="metrics.teachers.size && teachingSlots.size" class="card mt-4" :open="mode === 'teacher'">
      <summary class="cursor-pointer font-semibold">{{ tr('ภาระงานครู', 'Teacher Workloads') }}</summary>
      <ul class="mt-2 divide-y divide-slate-200">
        <li v-for="[id, count] in metrics.teachers" :key="id" class="flex justify-between gap-4 py-2" :class="{ 'font-semibold': mode === 'teacher' && selected === id }">
          <span>{{ id }} · {{ nameOf.teacher[id] }}</span><span class="shrink-0 tabular-nums">{{ count }} {{ tr('คาบ/สัปดาห์', 'periods/wk') }}</span>
        </li>
      </ul>
    </details>
    <details v-if="metrics.rooms.size && teachingSlots.size" class="card mt-4" :open="mode === 'room'">
      <summary class="cursor-pointer font-semibold">{{ tr('การใช้ห้อง', 'Room Utilization') }}</summary>
      <p class="mt-2 text-sm text-slate-600">{{ tr('คิดจากจำนวนคาบที่ห้องถูกใช้ หารด้วยคาบสอนทั้งหมดในสัปดาห์', 'Calculated from occupied periods divided by total weekly teaching slots') }}</p>
      <ul class="mt-2 divide-y divide-slate-200">
        <li v-for="[id, used] in metrics.rooms" :key="id" class="flex justify-between gap-4 py-2" :class="{ 'font-semibold': mode === 'room' && selected === id }">
          <span>{{ id }} · {{ nameOf.room[id] }}</span><span class="shrink-0 tabular-nums">{{ used.size }}/{{ teachingSlots.size }} {{ tr('คาบ', 'slots') }} · {{ (100 * used.size / teachingSlots.size).toFixed(1) }}%</span>
        </li>
      </ul>
    </details>
  </template>

  <!-- ตัวอย่างลอยขณะลากคาบเรียน -->
  <Teleport to="body">
    <div
      v-if="draggingBlock"
      class="pointer-events-none fixed z-50 rounded-xl border px-3 py-2 text-xs font-semibold shadow-lg"
      :class="hoverDest ? 'border-emerald-600 bg-emerald-50 text-emerald-950' : hoverSwapBlockId ? 'border-sky-600 bg-sky-50 text-sky-950' : 'border-slate-300 bg-white text-slate-800'"
      :style="{ left: `${dragPos.x + 14}px`, top: `${dragPos.y + 14}px` }"
    >
      <div>{{ draggingBlock.subject_id }} · {{ draggingBlock.length }} {{ tr('คาบ', 'periods') }}</div>
      <div v-if="hoverDest" class="text-emerald-700">{{ tr(`ปล่อยเพื่อวางที่ ${dayLabel(hoverDest.day)} คาบ ${formatPeriods(hoverDest.periods)}`, `Drop on ${dayLabel(hoverDest.day)} P${formatPeriods(hoverDest.periods)}`) }}</div>
      <div v-else-if="hoverSwapBlockId" class="flex items-center gap-1 text-sky-700"><ArrowLeftRight class="h-3.5 w-3.5" />{{ tr('ปล่อยเพื่อสลับคาบ', 'Drop to swap blocks') }}</div>
      <div v-else-if="loadingDestinations" class="text-slate-500">{{ tr('กำลังหาช่องว่าง…', 'Finding valid slots…') }}</div>
      <div v-else class="text-slate-500">{{ tr('ลากไปวางในช่องสีเขียว', 'Drag onto a green slot') }}</div>
    </div>
  </Teleport>

  <!-- หน้าต่างรายละเอียดคาบเรียน + แยกคาบ -->
  <dialog
    ref="detailDialog"
    aria-labelledby="lesson-detail-title"
    class="m-auto max-h-[85vh] w-[min(32rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/40"
    @click="onDetailBackdropClick"
    @close="detailTarget = null; detailError = ''"
  >
    <div v-if="detailInfo" class="space-y-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 id="lesson-detail-title" class="text-xl font-bold">{{ detailInfo.subjectId }}</h2>
          <p v-if="detailInfo.subjectName" class="text-slate-600">{{ detailInfo.subjectName }}</p>
        </div>
        <button ref="detailCloseBtn" type="button" class="btn-ghost !px-3 !py-1.5" @click="closeDetailDialog">{{ tr('ปิด', 'Close') }}</button>
      </div>

      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-slate-50 p-3.5 text-sm">
        <dt class="font-semibold text-slate-500">{{ tr('กลุ่มเรียน', 'Class Group') }}</dt>
        <dd>{{ detailInfo.groupName || '—' }}<span v-if="detailInfo.studentCount != null"> ({{ detailInfo.studentCount }} {{ tr('คน', 'students') }})</span></dd>

        <template v-if="detailInfo.advisorLabel">
          <dt class="font-semibold text-slate-500">{{ tr('ครูที่ปรึกษา', 'Advisor') }}</dt>
          <dd>{{ detailInfo.advisorLabel }}</dd>
        </template>

        <dt class="font-semibold text-slate-500">{{ tr('ครูผู้สอน', 'Teacher') }}</dt>
        <dd>{{ detailInfo.teacherName || '—' }}</dd>

        <dt class="font-semibold text-slate-500">{{ tr('ห้องเรียน', 'Room') }}</dt>
        <dd>{{ detailInfo.roomName || '—' }}<span v-if="detailInfo.roomCapacity != null"> ({{ tr('จุ', 'cap') }} {{ detailInfo.roomCapacity }})</span></dd>

        <dt class="font-semibold text-slate-500">{{ tr('วันและเวลา', 'Schedule') }}</dt>
        <dd>
          {{ dayLongLabel(detailInfo.day) }} {{ tr('คาบ', 'P') }} {{ formatPeriods(detailInfo.periods) }}
          <span v-if="detailInfo.start && detailInfo.end"> ({{ detailInfo.start }}–{{ detailInfo.end }})</span>
          · {{ detailInfo.length }} {{ tr('คาบ', 'periods') }}
        </dd>
      </dl>

      <div v-if="splitOptions.length" class="space-y-3 border-t border-slate-200 pt-3">
        <div class="rounded-xl border border-slate-200 p-3">
          <p class="flex items-center gap-1.5 text-sm font-semibold"><Split class="h-4 w-4" />{{ tr('แยกคาบเรียน', 'Split Block') }}</p>
          <div class="mt-2 flex flex-wrap gap-2">
            <button v-for="opt in splitOptions" :key="opt.splitAt" type="button" class="btn-ghost !px-3 !py-1.5 text-sm" :disabled="mutating" @click="splitDetailBlock(opt.splitAt)">
              {{ tr('แยกเป็น', 'Split into') }} {{ opt.label }}
            </button>
          </div>
        </div>
      </div>

      <ActionModal v-if="detailError" error @close="detailError = ''">{{ detailError }}</ActionModal>
    </div>
  </dialog>
  </div>
</template>
