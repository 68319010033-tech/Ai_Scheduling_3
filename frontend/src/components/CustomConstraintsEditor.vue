<script setup>
import { computed, ref, watch } from 'vue'
import { Plus, SlidersHorizontal, Trash2, X } from 'lucide-vue-next'
import { useDataset } from '../stores/dataset'
import { useAuth } from '../stores/auth'
import { readJson } from '../lib/scheduleResult'
import { dayFullName, dayName, tr } from '../lib/preferences'

const props = defineProps({
  disabled: Boolean,
})

const store = useDataset()
const auth = useAuth()

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']

const CONSTRAINT_TYPES = computed(() => [
  {
    type: 'teacher_unavailable',
    label: tr('ครูไม่ว่าง (ห้ามจัดสอน)', 'Teacher unavailable'),
    desc: tr('ห้ามจัดครูที่ระบุ หรือครูตามตำแหน่ง (Leader / Teacher) สอนในวัน/คาบที่เลือก', 'Block a teacher or role from teaching on chosen day/periods'),
  },
  {
    type: 'room_unavailable',
    label: tr('ห้องเรียนไม่ว่าง (งดใช้งาน)', 'Room unavailable'),
    desc: tr('ห้ามใช้ห้องเรียนที่ระบุในวัน/คาบที่เลือก', 'Prevent a room from being assigned on chosen day/periods'),
  },
  {
    type: 'group_unavailable',
    label: tr('กลุ่มเรียนไม่ว่าง (งดจัดเรียน)', 'Class group unavailable'),
    desc: tr('ห้ามจัดเรียนให้กลุ่มที่ระบุในวัน/คาบที่เลือก', 'Prevent a class group from having classes on chosen day/periods'),
  },
  {
    type: 'pin_slot',
    label: tr('ล็อกวิชา / คาบ / ครู / ห้องเอง', 'Pin subject to slot / teacher / room'),
    desc: tr('บังคับรายวิชา (ของกลุ่มที่ระบุหรือทุกกลุ่ม) ให้อยู่ในวัน คาบ ครู หรือห้องที่ต้องการ', 'Force a subject onto a specific day, start period, teacher, or room'),
  },
  {
    type: 'max_periods_per_day',
    label: tr('จำกัดจำนวนคาบสูงสุดต่อวัน', 'Max periods per day'),
    desc: tr('จำกัดจำนวนคาบเรียนสูงสุดต่อวันสำหรับกลุ่มเรียนหรือครู (ทั้งสัปดาห์หรือระบุวัน)', 'Cap daily periods for a group or teacher (every day or specific day)'),
  },
])

const teachers = computed(() => (store.tables.teacher?.rows ?? []).filter((r) => r.teacher_id))
const rooms = computed(() => (store.tables.room?.rows ?? []).filter((r) => r.room_id))
const groups = computed(() => (store.tables.student_group?.rows ?? []).filter((r) => r.group_id))
const subjects = computed(() => (store.tables.subject?.rows ?? []).filter((r) => r.subject_id))
const periods = computed(() => {
  const nums = [...new Set((store.tables.timeslot?.rows ?? []).map((s) => Number(s.period)).filter((p) => Number.isInteger(p) && p > 0 && p !== 5))].sort((a, b) => a - b)
  return nums.length ? nums : [1, 2, 3, 4, 6, 7, 8, 9, 10]
})

const showForm = ref(false)
const syncing = ref(false)
const formError = ref('')

// ฟอร์มสร้างเงื่อนไขใหม่
const type = ref('max_periods_per_day')
const teacherTargetMode = ref('teacher') // 'teacher' | 'role'
const teacherId = ref('')
const role = ref('Leader')
const roomId = ref('')
const groupId = ref('')
const subjectId = ref('')
const day = ref('Tue')
const selectedPeriods = ref([])
const startPeriod = ref('')
const pinDay = ref('')
const pinTeacherId = ref('')
const pinRoomId = ref('')
const maxTargetType = ref('group') // 'group' | 'teacher'
const maxTargetId = ref('')
const maxPeriods = ref(2)
const maxDay = ref('')
const customLabel = ref('')

const hasServerDataset = computed(() =>
  Boolean(store.serverSource?.id && store.serverSource.ownerId === auth.user?.id && Number.isInteger(store.serverSource.version))
)

const activeCount = computed(() => store.customConstraints.filter((c) => c.enabled !== false).length)

function resetFormDefaults() {
  formError.value = ''
  customLabel.value = ''
  selectedPeriods.value = []
  teacherId.value = teachers.value[0]?.teacher_id ?? ''
  role.value = 'Leader'
  roomId.value = rooms.value[0]?.room_id ?? ''
  groupId.value = groups.value[0]?.group_id ?? ''
  subjectId.value = subjects.value[0]?.subject_id ?? ''
  day.value = 'Tue'
  pinDay.value = ''
  startPeriod.value = ''
  pinTeacherId.value = ''
  pinRoomId.value = ''
  maxTargetType.value = 'group'
  maxTargetId.value = groups.value[0]?.group_id ?? ''
  maxPeriods.value = 2
  maxDay.value = ''
}

watch(maxTargetType, (next) => {
  maxTargetId.value = next === 'teacher'
    ? (teachers.value[0]?.teacher_id ?? '')
    : (groups.value[0]?.group_id ?? '')
})

watch(type, (next) => {
  formError.value = ''
  if (next === 'pin_slot') groupId.value = ''
  else if (next === 'group_unavailable' && !groupId.value) groupId.value = groups.value[0]?.group_id ?? ''
})

watch(showForm, (open) => {
  if (open) resetFormDefaults()
})

function togglePeriod(p) {
  if (selectedPeriods.value.includes(p)) {
    selectedPeriods.value = selectedPeriods.value.filter((x) => x !== p)
  } else {
    selectedPeriods.value = [...selectedPeriods.value, p].sort((a, b) => a - b)
  }
}

function buildLabel(cType, params) {
  const pText = params.periods?.length
    ? tr(` คาบ ${params.periods.join(',')}`, ` P${params.periods.join(',')}`)
    : tr(' ทั้งวัน', ' all day')
  if (cType === 'teacher_unavailable') {
    const who = params.teacherId
      ? tr(`ครู ${params.teacherId}`, `Teacher ${params.teacherId}`)
      : tr(`ตำแหน่ง ${params.role}`, `Role ${params.role}`)
    return `${who} ${tr('ห้ามสอน', 'unavailable')} ${dayName(params.day)}${pText}`
  }
  if (cType === 'room_unavailable') {
    return `${tr(`ห้อง ${params.roomId} งดใช้งาน`, `Room ${params.roomId} blocked`)} ${dayName(params.day)}${pText}`
  }
  if (cType === 'group_unavailable') {
    return `${tr(`กลุ่ม ${params.groupId} งดเรียน`, `Group ${params.groupId} blocked`)} ${dayName(params.day)}${pText}`
  }
  if (cType === 'pin_slot') {
    const parts = [tr(`ล็อกวิชา ${params.subjectId}`, `Pin ${params.subjectId}`)]
    if (params.groupId) parts.push(tr(`กลุ่ม ${params.groupId}`, `Group ${params.groupId}`))
    if (params.day) parts.push(dayName(params.day))
    if (params.startPeriod) parts.push(tr(`เริ่มคาบ ${params.startPeriod}`, `start P${params.startPeriod}`))
    if (params.teacherId) parts.push(tr(`ครู ${params.teacherId}`, `Teacher ${params.teacherId}`))
    if (params.roomId) parts.push(tr(`ห้อง ${params.roomId}`, `Room ${params.roomId}`))
    return parts.join(' · ')
  }
  if (cType === 'max_periods_per_day') {
    const who = params.targetType === 'teacher'
      ? tr(`ครู ${params.targetId}`, `Teacher ${params.targetId}`)
      : tr(`กลุ่ม ${params.targetId}`, `Group ${params.targetId}`)
    const dayPart = params.day ? ` (${dayFullName(params.day)})` : tr(' (ทุกวัน)', ' (every day)')
    return `${who} ${tr(`ไม่เกิน ${params.maxPeriods} คาบ/วัน`, `max ${params.maxPeriods} periods/day`)}${dayPart}`
  }
  return cType
}

function buildPayload() {
  let params = {}
  if (type.value === 'teacher_unavailable') {
    if (teacherTargetMode.value === 'teacher') {
      if (!teacherId.value) throw new Error(tr('กรุณาเลือกครูผู้สอน', 'Please select a teacher'))
      params = { teacherId: teacherId.value, day: day.value, periods: [...selectedPeriods.value] }
    } else {
      params = { role: role.value, day: day.value, periods: [...selectedPeriods.value] }
    }
  } else if (type.value === 'room_unavailable') {
    if (!roomId.value) throw new Error(tr('กรุณาเลือกห้องเรียน', 'Please select a room'))
    params = { roomId: roomId.value, day: day.value, periods: [...selectedPeriods.value] }
  } else if (type.value === 'group_unavailable') {
    if (!groupId.value) throw new Error(tr('กรุณาเลือกกลุ่มเรียน', 'Please select a class group'))
    params = { groupId: groupId.value, day: day.value, periods: [...selectedPeriods.value] }
  } else if (type.value === 'pin_slot') {
    if (!subjectId.value) throw new Error(tr('กรุณาเลือกรายวิชา', 'Please select a subject'))
    const sp = startPeriod.value !== '' ? Number(startPeriod.value) : null
    if (!pinDay.value && !sp && !pinTeacherId.value && !pinRoomId.value) {
      throw new Error(tr('กรุณาระบุอย่างน้อย 1 อย่าง: วัน, คาบเริ่มต้น, ครู หรือห้อง', 'Specify at least one of: day, start period, teacher, or room'))
    }
    params = {
      subjectId: subjectId.value,
      ...(groupId.value ? { groupId: groupId.value } : {}),
      ...(pinDay.value ? { day: pinDay.value } : {}),
      ...(sp ? { startPeriod: sp } : {}),
      ...(pinTeacherId.value ? { teacherId: pinTeacherId.value } : {}),
      ...(pinRoomId.value ? { roomId: pinRoomId.value } : {}),
    }
  } else if (type.value === 'max_periods_per_day') {
    if (!maxTargetId.value) throw new Error(tr('กรุณาเลือกกลุ่มเรียนหรือครู', 'Please select a target group or teacher'))
    const cap = Number(maxPeriods.value)
    if (!Number.isInteger(cap) || cap < 0 || cap > 12) {
      throw new Error(tr('จำนวนคาบสูงสุดต้องอยู่ระหว่าง 0–12 คาบ', 'Max periods must be an integer between 0 and 12'))
    }
    params = {
      targetType: maxTargetType.value,
      targetId: maxTargetId.value,
      maxPeriods: cap,
      ...(maxDay.value ? { day: maxDay.value } : {}),
    }
  }

  return {
    type: type.value,
    enabled: true,
    label: customLabel.value.trim() || buildLabel(type.value, params),
    params,
  }
}

async function addConstraint() {
  if (syncing.value || props.disabled) return
  formError.value = ''
  let payload
  try {
    payload = buildPayload()
  } catch (cause) {
    formError.value = cause.message
    return
  }

  if (hasServerDataset.value) {
    syncing.value = true
    try {
      const res = await readJson(`/api/datasets/${encodeURIComponent(store.serverSource.id)}/constraints`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, datasetVersion: store.serverSource.version }),
      })
      store.serverSource = { ...store.serverSource, version: res.version }
      store.setCustomConstraints(res.customConstraints ?? [...store.customConstraints, res.constraint])
      showForm.value = false
    } catch (cause) {
      formError.value = cause.message || tr('เพิ่มเงื่อนไขไม่สำเร็จ', 'Could not add constraint')
    } finally {
      syncing.value = false
    }
    return
  }

  store.addCustomConstraint({
    id: `local_${crypto.randomUUID().slice(0, 8)}`,
    ...payload,
  })
  showForm.value = false
}

async function toggleConstraint(item) {
  if (syncing.value || props.disabled) return
  const nextEnabled = item.enabled === false
  formError.value = ''
  if (hasServerDataset.value && item.id && !item.id.startsWith('local_')) {
    syncing.value = true
    try {
      const res = await readJson(`/api/datasets/${encodeURIComponent(store.serverSource.id)}/constraints/${encodeURIComponent(item.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled, datasetVersion: store.serverSource.version }),
      })
      store.serverSource = { ...store.serverSource, version: res.version }
      store.setCustomConstraints(res.customConstraints ?? store.customConstraints)
    } catch (cause) {
      formError.value = cause.message || tr('อัปเดตเงื่อนไขไม่สำเร็จ', 'Could not update constraint')
    } finally {
      syncing.value = false
    }
    return
  }
  store.toggleCustomConstraint(item.id, nextEnabled)
}

async function removeConstraint(item) {
  if (syncing.value || props.disabled) return
  formError.value = ''
  if (hasServerDataset.value && item.id && !item.id.startsWith('local_')) {
    syncing.value = true
    try {
      const res = await readJson(
        `/api/datasets/${encodeURIComponent(store.serverSource.id)}/constraints/${encodeURIComponent(item.id)}?datasetVersion=${encodeURIComponent(store.serverSource.version)}`,
        { method: 'DELETE' }
      )
      store.serverSource = { ...store.serverSource, version: res.version }
      store.setCustomConstraints(res.customConstraints ?? store.customConstraints.filter((c) => c.id !== item.id))
    } catch (cause) {
      formError.value = cause.message || tr('ลบเงื่อนไขไม่สำเร็จ', 'Could not delete constraint')
    } finally {
      syncing.value = false
    }
    return
  }
  store.removeCustomConstraint(item.id)
}

function typeTitle(t) {
  return CONSTRAINT_TYPES.value.find((item) => item.type === t)?.label ?? t
}
</script>

<template>
  <section class="card mt-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <SlidersHorizontal class="size-5 shrink-0 text-primary-700" aria-hidden="true" />
        <div>
          <h2 class="text-lg font-bold">{{ tr('เงื่อนไขเพิ่มเติม (กำหนดเอง)', 'Custom Manual Constraints') }}</h2>
          <p class="text-xs text-slate-500">{{ tr('ไม่บังคับ — เพิ่มกฎเฉพาะของโรงเรียน เช่น ครูไม่ว่าง ปิดห้อง ล็อกวิชา หรือจำกัดคาบต่อวัน', 'Optional — block teacher/room/group slots, pin a subject, or cap daily periods') }}</p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <span v-if="store.customConstraints.length" class="status-chip bg-primary-50 text-primary-700">
          {{ tr(`เปิดใช้ ${activeCount}/${store.customConstraints.length} ข้อ`, `${activeCount}/${store.customConstraints.length} enabled`) }}
        </span>
        <button
          type="button"
          class="btn-ghost !min-h-9 !px-3 !py-1.5 text-sm"
          :disabled="disabled || syncing || !store.allFilesReady"
          @click="showForm = !showForm"
        >
          <component :is="showForm ? X : Plus" class="size-4" />
          {{ showForm ? tr('ปิดฟอร์ม', 'Cancel') : tr('เพิ่มเงื่อนไข', 'Add Constraint') }}
        </button>
      </div>
    </div>

    <p v-if="formError" role="alert" class="mt-3 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
      {{ formError }}
    </p>

    <!-- ฟอร์มเพิ่มเงื่อนไขใหม่ -->
    <form v-if="showForm" class="mt-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4" @submit.prevent="addConstraint">
      <div>
        <label for="cc-type" class="block text-sm font-semibold">{{ tr('ประเภทเงื่อนไข', 'Constraint Type') }}</label>
        <select id="cc-type" v-model="type" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" :disabled="syncing">
          <option v-for="ct in CONSTRAINT_TYPES" :key="ct.type" :value="ct.type">{{ ct.label }}</option>
        </select>
        <p class="mt-1 text-xs text-slate-600">{{ CONSTRAINT_TYPES.find((x) => x.type === type)?.desc }}</p>
      </div>

      <!-- 1. teacher_unavailable -->
      <template v-if="type === 'teacher_unavailable'">
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="block text-sm font-semibold">{{ tr('ระบุเป้าหมาย', 'Target') }}</label>
            <div class="mt-1 flex gap-2">
              <button type="button" class="flex-1 rounded-lg border px-3 py-2 text-xs font-semibold" :class="teacherTargetMode === 'teacher' ? 'border-primary-700 bg-primary-700 text-white' : 'border-slate-300 bg-white text-slate-700'" @click="teacherTargetMode = 'teacher'">{{ tr('ระบุครู', 'Specific Teacher') }}</button>
              <button type="button" class="flex-1 rounded-lg border px-3 py-2 text-xs font-semibold" :class="teacherTargetMode === 'role' ? 'border-primary-700 bg-primary-700 text-white' : 'border-slate-300 bg-white text-slate-700'" @click="teacherTargetMode = 'role'">{{ tr('ตามตำแหน่ง', 'By Role') }}</button>
            </div>
          </div>
          <div v-if="teacherTargetMode === 'teacher'">
            <label for="cc-teacher" class="block text-sm font-semibold">{{ tr('ครูผู้สอน', 'Teacher') }}</label>
            <select id="cc-teacher" v-model="teacherId" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option v-for="t in teachers" :key="t.teacher_id" :value="t.teacher_id">{{ t.teacher_id }} · {{ t.teacher_name }}</option>
            </select>
          </div>
          <div v-else>
            <label for="cc-role" class="block text-sm font-semibold">{{ tr('ตำแหน่งครู', 'Teacher Role') }}</label>
            <select id="cc-role" v-model="role" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="Leader">Leader</option>
              <option value="Teacher">Teacher</option>
            </select>
          </div>
        </div>
      </template>

      <!-- 2. room_unavailable -->
      <div v-else-if="type === 'room_unavailable'">
        <label for="cc-room" class="block text-sm font-semibold">{{ tr('ห้องเรียน', 'Room') }}</label>
        <select id="cc-room" v-model="roomId" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
          <option v-for="r in rooms" :key="r.room_id" :value="r.room_id">{{ r.room_id }} · {{ r.room_name }} ({{ r.room_type }})</option>
        </select>
      </div>

      <!-- 3. group_unavailable -->
      <div v-else-if="type === 'group_unavailable'">
        <label for="cc-group" class="block text-sm font-semibold">{{ tr('กลุ่มเรียน', 'Class Group') }}</label>
        <select id="cc-group" v-model="groupId" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
          <option v-for="g in groups" :key="g.group_id" :value="g.group_id">{{ g.group_id }} · {{ g.group_name }}</option>
        </select>
      </div>

      <!-- วัน + คาบ (สำหรับ *_unavailable) -->
      <template v-if="['teacher_unavailable', 'room_unavailable', 'group_unavailable'].includes(type)">
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label for="cc-day" class="block text-sm font-semibold">{{ tr('วัน', 'Day') }}</label>
            <select id="cc-day" v-model="day" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option v-for="d in DAYS" :key="d" :value="d">{{ dayFullName(d) }}</option>
            </select>
          </div>
          <div>
            <span class="block text-sm font-semibold">{{ tr('คาบที่ห้ามจัด (ไม่เลือก = ทั้งวัน)', 'Blocked Periods (none = all day)') }}</span>
            <div class="mt-1 flex flex-wrap gap-1.5">
              <button
                v-for="p in periods"
                :key="p"
                type="button"
                class="min-w-9 rounded-lg border px-2 py-1 text-xs font-semibold transition-colors"
                :class="selectedPeriods.includes(p) ? 'border-primary-700 bg-primary-700 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-primary-600'"
                @click="togglePeriod(p)"
              >
                {{ p }}
              </button>
            </div>
          </div>
        </div>
      </template>

      <!-- 4. pin_slot -->
      <template v-else-if="type === 'pin_slot'">
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label for="cc-pin-subj" class="block text-sm font-semibold">{{ tr('รายวิชา (จำเป็น)', 'Subject (required)') }}</label>
            <select id="cc-pin-subj" v-model="subjectId" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option v-for="s in subjects" :key="s.subject_id" :value="s.subject_id">{{ s.subject_id }} · {{ s.subject_name }}</option>
            </select>
          </div>
          <div>
            <label for="cc-pin-group" class="block text-sm font-semibold">{{ tr('กลุ่มเรียน (ไม่ระบุ = ทุกกลุ่ม)', 'Group (optional = all)') }}</label>
            <select id="cc-pin-group" v-model="groupId" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">{{ tr('ทุกกลุ่มที่ลงทะเบียน', 'All registered groups') }}</option>
              <option v-for="g in groups" :key="g.group_id" :value="g.group_id">{{ g.group_id }} · {{ g.group_name }}</option>
            </select>
          </div>
          <div>
            <label for="cc-pin-day" class="block text-sm font-semibold">{{ tr('วัน (ไม่บังคับ)', 'Day (optional)') }}</label>
            <select id="cc-pin-day" v-model="pinDay" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">{{ tr('ไม่ระบุวัน', 'Any day') }}</option>
              <option v-for="d in DAYS" :key="d" :value="d">{{ dayFullName(d) }}</option>
            </select>
          </div>
          <div>
            <label for="cc-pin-start" class="block text-sm font-semibold">{{ tr('คาบเริ่มต้น (ไม่บังคับ)', 'Start Period (optional)') }}</label>
            <select id="cc-pin-start" v-model="startPeriod" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">{{ tr('ไม่ระบุคาบ', 'Any period') }}</option>
              <option v-for="p in periods" :key="p" :value="String(p)">{{ tr(`คาบ ${p}`, `Period ${p}`) }}</option>
            </select>
          </div>
          <div>
            <label for="cc-pin-teacher" class="block text-sm font-semibold">{{ tr('ครูผู้สอน (ไม่บังคับ)', 'Teacher (optional)') }}</label>
            <select id="cc-pin-teacher" v-model="pinTeacherId" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">{{ tr('ไม่ระบุครู', 'Any eligible teacher') }}</option>
              <option v-for="t in teachers" :key="t.teacher_id" :value="t.teacher_id">{{ t.teacher_id }} · {{ t.teacher_name }}</option>
            </select>
          </div>
          <div>
            <label for="cc-pin-room" class="block text-sm font-semibold">{{ tr('ห้องเรียน (ไม่บังคับ)', 'Room (optional)') }}</label>
            <select id="cc-pin-room" v-model="pinRoomId" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">{{ tr('ไม่ระบุห้อง', 'Any suitable room') }}</option>
              <option v-for="r in rooms" :key="r.room_id" :value="r.room_id">{{ r.room_id }} · {{ r.room_name }}</option>
            </select>
          </div>
        </div>
      </template>

      <!-- 5. max_periods_per_day -->
      <template v-else-if="type === 'max_periods_per_day'">
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label for="cc-max-target-type" class="block text-sm font-semibold">{{ tr('จำกัดสำหรับ', 'Apply To') }}</label>
            <select id="cc-max-target-type" v-model="maxTargetType" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="group">{{ tr('กลุ่มเรียน', 'Class Group') }}</option>
              <option value="teacher">{{ tr('ครูผู้สอน', 'Teacher') }}</option>
            </select>
          </div>
          <div>
            <label for="cc-max-target-id" class="block text-sm font-semibold">{{ maxTargetType === 'teacher' ? tr('เลือกครู', 'Select Teacher') : tr('เลือกกลุ่มเรียน', 'Select Class Group') }}</label>
            <select id="cc-max-target-id" v-model="maxTargetId" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <template v-if="maxTargetType === 'teacher'">
                <option v-for="t in teachers" :key="t.teacher_id" :value="t.teacher_id">{{ t.teacher_id }} · {{ t.teacher_name }}</option>
              </template>
              <template v-else>
                <option v-for="g in groups" :key="g.group_id" :value="g.group_id">{{ g.group_id }} · {{ g.group_name }}</option>
              </template>
            </select>
          </div>
          <div>
            <label for="cc-max-day" class="block text-sm font-semibold">{{ tr('วัน', 'Day') }}</label>
            <select id="cc-max-day" v-model="maxDay" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">{{ tr('ทุกวัน (จันทร์–ศุกร์)', 'Every day (Mon–Fri)') }}</option>
              <option v-for="d in DAYS" :key="d" :value="d">{{ dayFullName(d) }}</option>
            </select>
          </div>
          <div>
            <label for="cc-max-cap" class="block text-sm font-semibold">{{ tr('จำนวนคาบสูงสุดต่อวัน (0–12)', 'Max Periods per Day (0–12)') }}</label>
            <input id="cc-max-cap" v-model.number="maxPeriods" type="number" min="0" max="12" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
          </div>
        </div>
      </template>

      <div>
        <label for="cc-label" class="block text-sm font-semibold">{{ tr('ชื่อคำอธิบายสั้น (ไม่บังคับ — ระบบสร้างให้อัตโนมัติ)', 'Custom Label (optional — auto-generated if empty)') }}</label>
        <input id="cc-label" v-model="customLabel" type="text" maxlength="120" :placeholder="tr('เช่น วันอังคารสอบไม่เกิน 2 คาบ', 'e.g. Max 2 periods on Tuesday')" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
      </div>

      <div class="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" class="btn-ghost !min-h-10 text-sm" :disabled="syncing" @click="showForm = false">{{ tr('ยกเลิก', 'Cancel') }}</button>
        <button type="submit" class="btn !min-h-10 text-sm" :disabled="syncing">
          <Plus class="size-4" /> {{ syncing ? tr('กำลังบันทึก…', 'Saving…') : tr('เพิ่มเงื่อนไขนี้', 'Save Constraint') }}
        </button>
      </div>
    </form>

    <!-- รายการเงื่อนไขเพิ่มเติมที่เพิ่มไว้ -->
    <ul v-if="store.customConstraints.length" class="mt-3 space-y-2">
      <li
        v-for="item in store.customConstraints"
        :key="item.id"
        class="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition-colors"
        :class="item.enabled !== false ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 bg-slate-50 opacity-75'"
      >
        <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            :checked="item.enabled !== false"
            class="size-4 shrink-0 accent-emerald-700"
            :disabled="disabled || syncing"
            @change="toggleConstraint(item)"
          />
          <span class="min-w-0">
            <span class="block font-semibold">{{ item.label }}</span>
            <span class="block text-xs text-slate-500">{{ typeTitle(item.type) }}</span>
          </span>
        </label>
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
          :disabled="disabled || syncing"
          :aria-label="tr('ลบเงื่อนไข', 'Delete constraint')"
          @click="removeConstraint(item)"
        >
          <Trash2 class="size-4" />
        </button>
      </li>
    </ul>
    <p v-else-if="!showForm" class="mt-3 text-sm text-slate-500">
      {{ store.allFilesReady
        ? tr('ยังไม่มีเงื่อนไขเพิ่มเติม — กด “เพิ่มเงื่อนไข” หากต้องการกำหนดข้อจำกัดเฉพาะเพิ่มเติมนอกเหนือจาก A–E', 'No custom constraints yet — click “Add Constraint” to add school-specific limits beyond A–E.')
        : tr('นำเข้าไฟล์ CSV ให้ครบ 7 ไฟล์ก่อนเพื่อเพิ่มเงื่อนไขเพิ่มเติม', 'Upload all 7 CSV files first to create custom constraints.') }}
    </p>
  </section>
</template>
