<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeftRight, CalendarDays, Merge, Move, Split, Undo2, UploadCloud, X } from 'lucide-vue-next'
import TimetableGrid from '../components/TimetableGrid.vue'
import TimetablePrint from '../components/TimetablePrint.vue'
import { useDataset } from '../stores/dataset'
import { downloadBlob, readCsvFile } from '../lib/csv'
import { COLS } from '../lib/checkSchedule'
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
const detailRoomId = ref('')
const detailCurrentRooms = ref([])
const detailRoomsLoading = ref(false)
const detailError = ref('')

let destinationsController = null
let pendingDestinationsPromise = null
let loadedForBlockId = ''

const rows = computed(() => scheduleResult.value?.rows ?? [])
const events = computed(() => scheduleResult.value?.events ?? [])
const scheduleId = computed(() => scheduleResult.value?.id ?? '')
const sourceName = computed(() => scheduleResult.value?.name ?? '')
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
  return {
    mode: kind,
    label,
    entries: ids.map((id) => ({
      key: `${kind}:${id}`,
      mode: kind,
      label,
      title: [id, nameOf.value[kind][id]].filter(Boolean).join(' · '),
      rows: grouped.get(id) ?? [],
    })),
  }
}))
const selectedRows = computed(() => rows.value.filter((row) => row[KEY[mode.value]] === selected.value))

const options = computed(() => {
  const names = nameOf.value[mode.value]
  const q = query.value.trim().toLocaleLowerCase('th')
  return [...new Set([...Object.keys(names), ...rows.value.map((r) => r[KEY[mode.value]])])]
    .filter((id) => id && `${id} ${names[id] ?? ''}`.toLocaleLowerCase('th').includes(q)).sort()
})
watch(mode, () => { query.value = ''; clearSelection() })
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
      reasons[key] = `ห้อง ${preferredRoomId.value} ไม่ว่างตลอดช่วงเวลานี้ (เลือก “ห้องอัตโนมัติ” เพื่อวางในห้องว่างอื่นได้)`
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
      editError.value = `ค้นหาช่องว่างไม่ได้ · ${cause.message}`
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
  const noticeText = updated.notices?.length ? updated.notices.join(' · ') : fallbackNotice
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
    applyServerMutation(updated, 'ย้ายคาบเรียนเรียบร้อยแล้ว')
    return true
  } catch (cause) {
    editError.value = cause.message || 'ย้ายคาบเรียนไม่สำเร็จ'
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
    applyServerMutation(updated, 'สลับคาบเรียนเรียบร้อยแล้ว')
    return true
  } catch (cause) {
    editError.value = cause.message || 'ไม่สามารถสลับคาบเรียนคู่นี้ได้'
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
    applyServerMutation(updated, 'ย้อนกลับการแก้ไขล่าสุดแล้ว')
  } catch (cause) {
    editError.value = `ย้อนกลับไม่ได้ · ${cause.message}`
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

  // ถ้ารีบปล่อยก่อน available-slots ตอบกลับ ให้รอคำตอบก่อนตัดสินใจ
  if (loadingDestinations.value && pendingDestinationsPromise) {
    await pendingDestinationsPromise
  }

  const dest = resolveDestinationAtCell(movableDestinations.value, day, period)
  if (dest) {
    await commitMove(blockId, dest)
    return
  }

  // ถ้าปล่อยลงบนคาบอื่นที่มีความยาวเท่ากัน ลองสลับคาบ (swap)
  const target = targetBlockId ? eventById.value.get(targetBlockId) : null
  if (dragged && target && targetBlockId !== blockId) {
    if (Number(target.length) === Number(dragged.length)) {
      await commitSwap(blockId, targetBlockId)
    } else {
      editError.value = `ไม่สามารถสลับคาบที่มีความยาวไม่เท่ากัน (${dragged.length} คาบ กับ ${target.length} คาบ)`
      if (!editMode.value) clearSelection()
    }
    return
  }

  // ถ้าปล่อยลงช่องเดิม ไม่ต้องทำอะไร
  if (dragged && (dragged.day === day && (dragged.periods ?? []).includes(Number(period)))) {
    if (!editMode.value) clearSelection()
    return
  }

  // ปล่อยลงช่องว่างที่ขัดเงื่อนไข → แสดงสาเหตุ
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
    // ถ้ามีคาบที่เลือกไว้แล้ว และแตะอีกคาบที่มีความยาวเท่ากัน ให้เปิดรายละเอียดหรือเลือกคาบใหม่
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

// หน้าต่างรายละเอียดคาบเรียน + เปลี่ยนห้อง / แยกคาบ / รวมคาบ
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
  return Array.from({ length: len - 1 }, (_, i) => ({ splitAt: i + 1, label: `${i + 1} + ${len - i - 1} คาบ` }))
})

const mergeCandidates = computed(() => {
  if (!canEdit.value || !detailBlock.value) return []
  return findMergeableBlocks(events.value, detailBlock.value)
})

async function openDetailDialog(target) {
  detailTarget.value = target
  detailError.value = ''
  detailRoomId.value = target.lesson.room_id
  detailCurrentRooms.value = []
  await nextTick()
  detailDialog.value?.showModal()
  detailCloseBtn.value?.focus()

  if (canEdit.value && target.blockId) {
    detailRoomsLoading.value = true
    try {
      const data = await fetchAvailableSlots(scheduleId.value, { blockId: target.blockId })
      const currentDest = (data.destinations ?? []).find((d) => d.isCurrent)
      detailCurrentRooms.value = currentDest?.availableRooms ?? []
    } catch {
      detailCurrentRooms.value = []
    } finally {
      detailRoomsLoading.value = false
    }
  }
}

function closeDetailDialog() {
  detailDialog.value?.close()
  detailTarget.value = null
  detailError.value = ''
}

function onDetailBackdropClick(e) {
  if (e.target === detailDialog.value) closeDetailDialog()
}

async function startMoveFromDetail() {
  const blockId = detailBlock.value?.event_id
  if (!blockId) return
  closeDetailDialog()
  editMode.value = true
  activeBlockId.value = String(blockId)
  preferredRoomId.value = ''
  await loadDestinations(String(blockId))
}

async function saveDetailRoom() {
  const info = detailInfo.value
  if (!info?.eventId || !detailRoomId.value || detailRoomId.value === info.roomId || mutating.value) return
  mutating.value = true
  detailError.value = ''
  try {
    const updated = await editSchedule(scheduleId.value, {
      action: 'move',
      blockId: info.eventId,
      timeslotIds: info.timeslotIds,
      roomId: detailRoomId.value,
      requireValid: true,
      dryRun: false,
    })
    applyServerMutation(updated, `เปลี่ยนห้องเป็น ${detailRoomId.value} แล้ว`)
    closeDetailDialog()
  } catch (cause) {
    detailError.value = cause.message || 'เปลี่ยนห้องเรียนไม่สำเร็จ'
  } finally {
    mutating.value = false
  }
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
    applyServerMutation(updated, 'แยกคาบเรียนเรียบร้อยแล้ว')
    closeDetailDialog()
  } catch (cause) {
    detailError.value = cause.message || 'แยกคาบเรียนไม่สำเร็จ'
  } finally {
    mutating.value = false
  }
}

async function mergeWithBlock(otherBlock) {
  const blockId = detailBlock.value?.event_id
  if (!blockId || !otherBlock?.event_id || mutating.value) return
  mutating.value = true
  detailError.value = ''
  try {
    const updated = await editSchedule(scheduleId.value, {
      action: 'merge',
      blockIdA: blockId,
      blockIdB: otherBlock.event_id,
      roomId: detailBlock.value.room_id,
      requireValid: true,
      dryRun: false,
    })
    applyServerMutation(updated, 'รวมคาบเรียนเรียบร้อยแล้ว')
    closeDetailDialog()
  } catch (cause) {
    detailError.value = cause.message || 'รวมคาบเรียนไม่สำเร็จ'
  } finally {
    mutating.value = false
  }
}

// ส่งออก PNG (ล้างไฮไลต์การแก้ไขก่อนจับภาพทุกครั้ง)
async function saveImage() {
  const table = grid.value?.querySelector('table')
  if (!table || savingImage.value) return
  clearSelection()
  await nextTick()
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
    clearSelection()
    editMode.value = false
    editNotice.value = ''
    editError.value = ''
    saveScheduleResult({ rows: p.rows, name: f.name, tables: store.ready ? JSON.parse(JSON.stringify(inputTables(store))) : null })
    if ('scheduleId' in route.query) {
      const nextQuery = { ...route.query }
      delete nextQuery.scheduleId
      await router.replace({ query: nextQuery })
    }
  } catch (e) { error.value = `อ่าน CSV ไม่สำเร็จ · ${e.message}` }
}

// ซิงก์ scheduleId ใน URL เพื่อรีเฟรชแล้วกลับมาตารางเดิมได้เสมอ
watch(scheduleId, (id) => {
  if (id && !route.query.scheduleId) {
    router.replace({ query: { ...route.query, scheduleId: id } })
  }
}, { immediate: true })

watch(() => route.query.scheduleId, async (id, _, onCleanup) => {
  loading.value = false
  error.value = ''
  if (typeof id !== 'string' || !id) return
  if (id === scheduleResult.value?.id && scheduleResult.value?.events?.length) return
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

onBeforeUnmount(() => destinationsController?.abort())
</script>

<template>
  <div class="workspace">
  <WorkflowHeader title="ตารางเรียน" description="สำรวจผลลัพธ์ตามกลุ่มเรียน ครู หรือห้อง พร้อมส่งออกตารางสำหรับใช้งานจริง" />

  <section class="card flex flex-wrap items-center gap-3">
    <span class="icon-tile"><CalendarDays class="size-5" /></span>
    <label class="btn-ghost cursor-pointer">
      <UploadCloud class="size-4" /> โหลด output.csv จากเครื่อง
      <input type="file" accept=".csv" class="sr-only" :disabled="loading" @change="pickFile" />
    </label>
    <span v-if="loading" role="status">กำลังโหลดตาราง…</span>
    <span v-else-if="rows.length" class="text-sm text-slate-600">
      {{ sourceName }} · {{ rows.length }} คาบตามกลุ่มเรียน
      <span v-if="!canEdit" class="text-slate-500">(อ่านอย่างเดียว · สร้างตารางจากหน้าจัดตารางเพื่อลากย้ายคาบ)</span>
    </span>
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
        <button
          v-if="canEdit"
          type="button"
          class="btn-ghost"
          :aria-pressed="editMode"
          :class="{ '!border-primary-700 !bg-primary-50 !text-primary-900': editMode }"
          :disabled="mutating"
          @click="toggleEditMode"
        >
          <Move class="h-4 w-4" />{{ editMode ? 'กำลังอยู่ในโหมดย้ายคาบ' : 'โหมดย้ายคาบ' }}
        </button>
        <button
          v-if="canEdit"
          type="button"
          class="btn-ghost"
          :disabled="!canUndo || mutating"
          @click="undoEdit"
        >
          <Undo2 class="h-4 w-4" />ย้อนกลับ<span v-if="undoDepth"> ({{ undoDepth }})</span>
        </button>
        <button class="btn-ghost" :aria-pressed="formal" :class="{ 'ring-1 ring-slate-700': formal }" :disabled="savingImage" @click="formal = !formal">ตารางขาวดำ</button>
        <button class="btn-ghost" :disabled="savingImage || !selected" @click="saveImage">{{ savingImage ? 'กำลังสร้างรูป…' : 'ดาวน์โหลด PNG' }}</button>
        <TimetablePrint :sections="sections" :slots="slots" :subjects="T('subject')" :active-key="`${mode}:${selected}`" />
      </template>
      <RouterLink to="/export" class="btn-ghost">ตรวจและส่งออก CSV / Excel</RouterLink>
    </div>

    <div v-if="canEdit && editMode && !activeBlock" class="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-primary-900" role="status">
      แตะเลือกคาบเรียนที่ต้องการย้าย แล้วแตะช่องสีเขียวเพื่อวาง (หรือลากคาบไปวางได้ทันที)
    </div>

    <div v-if="activeBlock && !draggingBlock" class="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm" aria-live="polite">
      <div>
        <p class="font-semibold text-primary-900">
          กำลังเลือกย้าย: {{ activeBlock.subject_id }} · {{ nameOf.subject[activeBlock.subject_id] ?? '' }} ({{ activeBlock.group_id }}, {{ activeBlock.length }} คาบ)
        </p>
        <p class="text-slate-700">
          <span v-if="loadingDestinations">กำลังตรวจสอบช่องว่างที่ย้ายลงได้…</span>
          <span v-else-if="movableDestinations.length">พบช่องว่างที่ย้ายลงได้ {{ movableDestinations.length }} ตำแหน่ง — คลิกช่องสีเขียวเพื่อย้าย หรือคลิกช่องสีแดงเพื่อดูเหตุผล</span>
          <span v-else>ไม่พบช่องว่างอื่นที่ย้ายลงได้โดยไม่ขัดเงื่อนไข (คลิกช่องสีแดงเพื่อดูสาเหตุ)</span>
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <select
          v-if="roomOptionsForActive.length > 1"
          v-model="preferredRoomId"
          aria-label="เลือกห้องปลายทาง"
          class="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
        >
          <option value="">ห้องอัตโนมัติ (แนะนำ)</option>
          <option v-for="rm in roomOptionsForActive" :key="rm.room_id" :value="rm.room_id">
            {{ rm.room_id }} · {{ rm.room_name }} ({{ rm.room_type }})
          </option>
        </select>
        <button type="button" class="btn-ghost !px-3 !py-1.5 text-sm" @click="clearSelection">ยกเลิกการเลือก</button>
      </div>
    </div>

    <p v-if="mutating" class="mt-2 text-sm font-semibold text-primary-700" role="status">กำลังบันทึกการแก้ไขตาราง…</p>
    <p v-if="editNotice" class="mt-2 flex items-center justify-between gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800" role="status">
      <span>{{ editNotice }}</span>
      <button type="button" class="rounded p-0.5 hover:bg-green-100" aria-label="ปิดข้อความแจ้งเตือน" @click="editNotice = ''"><X class="h-4 w-4" /></button>
    </p>
    <p v-if="blockedMessage" class="mt-2 flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
      <span>{{ blockedMessage }}</span>
      <button type="button" class="rounded p-0.5 hover:bg-amber-100" aria-label="ปิดข้อความ" @click="blockedMessage = ''"><X class="h-4 w-4" /></button>
    </p>
    <p v-if="editError" class="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ editError }}</p>
    </section>
    <p v-if="imageError" class="mt-2 text-sm text-red-700" role="alert">{{ imageError }}</p>

    <div v-if="selected && slots.length" ref="grid" class="mt-4 overflow-auto rounded-2xl border border-slate-200 bg-white">
      <TimetableGrid
        :rows="selectedRows"
        :slots="slots"
        :names="nameOf.subject"
        :colors="hue"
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

  <!-- ตัวอย่างลอยขณะลากคาบเรียน -->
  <Teleport to="body">
    <div
      v-if="draggingBlock"
      class="pointer-events-none fixed z-50 rounded-xl border px-3 py-2 text-xs font-semibold shadow-lg"
      :class="hoverDest ? 'border-emerald-600 bg-emerald-50 text-emerald-950' : hoverSwapBlockId ? 'border-sky-600 bg-sky-50 text-sky-950' : 'border-slate-300 bg-white text-slate-800'"
      :style="{ left: `${dragPos.x + 14}px`, top: `${dragPos.y + 14}px` }"
    >
      <div>{{ draggingBlock.subject_id }} · {{ draggingBlock.length }} คาบ</div>
      <div v-if="hoverDest" class="text-emerald-700">ปล่อยเพื่อวางที่ {{ dayLabel(hoverDest.day) }} คาบ {{ formatPeriods(hoverDest.periods) }}</div>
      <div v-else-if="hoverSwapBlockId" class="flex items-center gap-1 text-sky-700"><ArrowLeftRight class="h-3.5 w-3.5" />ปล่อยเพื่อสลับคาบ</div>
      <div v-else-if="loadingDestinations" class="text-slate-500">กำลังหาช่องว่าง…</div>
      <div v-else class="text-slate-500">ลากไปวางในช่องสีเขียว</div>
    </div>
  </Teleport>

  <!-- หน้าต่างรายละเอียดคาบเรียน + เปลี่ยนห้อง / แยก / รวม -->
  <dialog
    ref="detailDialog"
    aria-labelledby="lesson-detail-title"
    class="m-auto max-h-[85vh] w-[min(32rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/40"
    @click="onDetailBackdropClick"
  >
    <div v-if="detailInfo" class="space-y-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 id="lesson-detail-title" class="text-xl font-bold">{{ detailInfo.subjectId }}</h2>
          <p v-if="detailInfo.subjectName" class="text-slate-600">{{ detailInfo.subjectName }}</p>
        </div>
        <button ref="detailCloseBtn" type="button" class="btn-ghost !px-3 !py-1.5" @click="closeDetailDialog">ปิด</button>
      </div>

      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-slate-50 p-3.5 text-sm">
        <dt class="font-semibold text-slate-500">กลุ่มเรียน</dt>
        <dd>{{ detailInfo.groupId }}<span v-if="detailInfo.groupName"> · {{ detailInfo.groupName }}</span><span v-if="detailInfo.studentCount"> ({{ detailInfo.studentCount }} คน)</span></dd>

        <dt class="font-semibold text-slate-500">ครูผู้สอน</dt>
        <dd>{{ detailInfo.teacherId }}<span v-if="detailInfo.teacherName"> · {{ detailInfo.teacherName }}</span><span v-if="detailInfo.teacherRole"> ({{ detailInfo.teacherRole }})</span></dd>

        <dt class="font-semibold text-slate-500">ห้องเรียน</dt>
        <dd>{{ detailInfo.roomId }}<span v-if="detailInfo.roomName"> · {{ detailInfo.roomName }}</span><span v-if="detailInfo.roomType"> · {{ detailInfo.roomType }} (จุ {{ detailInfo.roomCapacity }})</span></dd>

        <dt class="font-semibold text-slate-500">วันและเวลา</dt>
        <dd>
          วัน{{ dayLabel(detailInfo.day) }} คาบ {{ formatPeriods(detailInfo.periods) }}
          <span v-if="detailInfo.start && detailInfo.end"> ({{ detailInfo.start }}–{{ detailInfo.end }})</span>
          · {{ detailInfo.length }} คาบ
        </dd>
      </dl>

      <div v-if="canEdit && detailInfo.eventId" class="space-y-3 border-t border-slate-200 pt-3">
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn" :disabled="mutating" @click="startMoveFromDetail">
            <Move class="h-4 w-4" />เลือกช่องย้ายคาบนี้
          </button>
        </div>

        <div v-if="detailCurrentRooms.length > 1" class="rounded-xl border border-slate-200 p-3">
          <label for="detail-room-select" class="block text-sm font-semibold">เปลี่ยนห้องเรียนในคาบเดิม</label>
          <div class="mt-2 flex flex-wrap gap-2">
            <select id="detail-room-select" v-model="detailRoomId" class="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" :disabled="mutating || detailRoomsLoading">
              <option v-for="rm in detailCurrentRooms" :key="rm.room_id" :value="rm.room_id">
                {{ rm.room_id }} · {{ rm.room_name }} ({{ rm.room_type }}, จุ {{ rm.capacity }})
              </option>
            </select>
            <button type="button" class="btn-ghost !py-2 text-sm" :disabled="mutating || detailRoomId === detailInfo.roomId" @click="saveDetailRoom">บันทึกห้อง</button>
          </div>
        </div>

        <div v-if="splitOptions.length" class="rounded-xl border border-slate-200 p-3">
          <p class="flex items-center gap-1.5 text-sm font-semibold"><Split class="h-4 w-4" />แยกคาบเรียน</p>
          <div class="mt-2 flex flex-wrap gap-2">
            <button v-for="opt in splitOptions" :key="opt.splitAt" type="button" class="btn-ghost !px-3 !py-1.5 text-sm" :disabled="mutating" @click="splitDetailBlock(opt.splitAt)">
              แยกเป็น {{ opt.label }}
            </button>
          </div>
        </div>

        <div v-if="mergeCandidates.length" class="rounded-xl border border-slate-200 p-3">
          <p class="flex items-center gap-1.5 text-sm font-semibold"><Merge class="h-4 w-4" />รวมกับคาบติดกัน</p>
          <div class="mt-2 flex flex-wrap gap-2">
            <button v-for="cand in mergeCandidates" :key="cand.event_id" type="button" class="btn-ghost !px-3 !py-1.5 text-sm" :disabled="mutating" @click="mergeWithBlock(cand)">
              รวมกับคาบ {{ formatPeriods(cand.periods) }} ({{ cand.room_id }})
            </button>
          </div>
        </div>
      </div>

      <p v-if="detailError" class="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ detailError }}</p>
    </div>
  </dialog>
  </div>
</template>
