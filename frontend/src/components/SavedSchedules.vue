<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { clearScheduleResult, readJson, saveScheduleResult, scheduleResult } from '../lib/scheduleResult'
import { postJson } from '../lib/savedWorkspace'
import { tr } from '../lib/preferences'

const route = useRoute()
const router = useRouter()
const selected = ref('')
const controller = new AbortController()
const options = { signal: controller.signal }
const schedules = ref([])
const name = ref('')
const pending = ref('')
const notice = ref('')
const error = ref('')

watch(() => scheduleResult.value?.id, () => { name.value = scheduleResult.value?.name ?? '' }, { immediate: true })

async function run(message, action) {
  if (pending.value) return
  pending.value = message
  notice.value = ''
  error.value = ''
  try { await action() }
  catch (cause) { if (!options.signal.aborted) error.value = cause.message }
  finally { pending.value = '' }
}

function refresh() {
  return run(tr('กำลังโหลดตารางที่บันทึกไว้…', 'Loading saved schedules…'), async () => {
    const data = await readJson('/api/schedules', options)
    schedules.value = (data.schedules ?? []).filter((item) => item.saved)
  })
}
onMounted(refresh)
onBeforeUnmount(() => controller.abort())

function save() {
  const title = name.value.trim()
  const id = scheduleResult.value?.id
  if (!id || !title) return
  return run(tr('กำลังบันทึกตาราง…', 'Saving schedule…'), async () => {
    const saved = await postJson(`/api/schedules/${encodeURIComponent(id)}/save`, { name: title }, options)
    const current = scheduleResult.value
    if (options.signal.aborted) return
    if (current?.id === id) saveScheduleResult({ ...current, name: saved.name || title })
    schedules.value = [saved, ...schedules.value.filter((item) => item.id !== saved.id)]
    selected.value = saved.id
    notice.value = tr('บันทึกตารางแล้ว', 'Schedule saved')
  })
}
function open() {
  if (selected.value && !pending.value) {
    router.push({ path: '/timetable', query: { ...route.query, scheduleId: selected.value, saved: '1' } })
  }
}

function closeCurrent() {
  if (pending.value) return
  clearScheduleResult()
  if (route.path === '/timetable' && (route.query.scheduleId || route.query.saved)) {
    const query = { ...route.query }
    delete query.scheduleId
    delete query.saved
    router.replace({ query })
  }
}

const deleteDialog = ref(null)
const deleteTarget = ref(null)

function requestDelete() {
  const item = schedules.value.find((schedule) => schedule.id === selected.value)
  if (!item || pending.value) return
  deleteTarget.value = item
  if (deleteDialog.value && !deleteDialog.value.open) deleteDialog.value.showModal()
}

function removeSelected() {
  const item = deleteTarget.value
  if (!item || pending.value) return
  deleteDialog.value?.close()
  return run(tr('กำลังลบตาราง…', 'Deleting schedule…'), async () => {
    await readJson(`/api/schedules/${encodeURIComponent(item.id)}`, { ...options, method: 'DELETE' })
    schedules.value = schedules.value.filter((schedule) => schedule.id !== item.id)
    selected.value = ''
    if (scheduleResult.value?.id === item.id) clearScheduleResult()
    if (route.path === '/timetable' && route.query.scheduleId === item.id) {
      const query = { ...route.query }
      delete query.scheduleId
      delete query.saved
      await router.replace({ query })
    }
    notice.value = tr('ลบตารางแล้ว', 'Schedule deleted')
  })
}
</script>

<template>
  <section class="card" aria-labelledby="saved-schedules-heading">
    <h2 id="saved-schedules-heading" class="text-lg font-bold">{{ tr('ตารางเรียนที่บันทึกไว้', 'Saved Timetables') }}</h2>
    <form v-if="scheduleResult?.id" class="mt-3" @submit.prevent="save">
      <label for="saved-schedule-name" class="block text-sm font-semibold">{{ tr('ชื่อตารางที่เปิดอยู่', 'Name for current timetable') }}</label>
      <div class="mt-1 flex flex-wrap gap-2">
        <input id="saved-schedule-name" v-model="name" class="min-w-40 flex-1 rounded-lg border border-slate-300 px-3 py-2" required maxlength="120" />
        <button type="submit" class="btn" :disabled="!!pending || !name.trim()">{{ tr('บันทึกตารางนี้', 'Save Timetable') }}</button>
        <button type="button" class="btn-ghost" :disabled="!!pending" @click="closeCurrent">{{ tr('ปิดตารางนี้', 'Close') }}</button>
      </div>
    </form>
    <div v-if="schedules.length" class="mt-3">
      <label for="saved-schedule-select" class="block text-sm font-semibold">{{ tr('เลือกตารางเรียนเดิม', 'Open a saved timetable') }}</label>
      <div class="mt-1 flex flex-wrap gap-2">
        <select id="saved-schedule-select" v-model="selected" :disabled="!!pending" class="min-w-40 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2">
          <option value="">{{ tr('เลือกตารางเรียน', 'Select timetable') }}</option>
          <option v-for="item in schedules" :key="item.id" :value="item.id">{{ item.name }} · {{ item.totalPeriods }} {{ tr('คาบ', 'periods') }}</option>
        </select>
        <button type="button" class="btn-ghost" :disabled="!!pending || !selected" @click="open">{{ tr('เปิดตาราง', 'Open') }}</button>
        <button type="button" class="btn-ghost text-red-700" :disabled="!!pending || !selected" @click="requestDelete">{{ tr('ลบตาราง', 'Delete') }}</button>
      </div>
    </div>
    <p v-else-if="!pending && !error" class="mt-2 text-sm text-slate-600">{{ tr('ยังไม่มีตารางที่บันทึกไว้', 'No saved timetables yet') }}</p>
    <p v-if="pending || notice" role="status" class="mt-2 text-sm text-primary-900">{{ pending || notice }}</p>
    <ActionModal v-if="error" error @close="error = ''">{{ error }} <button type="button" class="underline" :disabled="!!pending" @click="refresh">{{ tr('โหลดรายการใหม่', 'Reload') }}</button></ActionModal>
    <dialog ref="deleteDialog" aria-labelledby="delete-title" aria-describedby="delete-description" class="m-auto w-[min(26rem,calc(100%-2rem))] rounded-2xl border border-slate-200 bg-white p-6 shadow-xl backdrop:bg-slate-900/45" @close="deleteTarget = null">
      <h2 id="delete-title" class="text-lg font-bold text-primary-900">{{ tr('ลบตารางเรียนนี้หรือไม่?', 'Delete this timetable?') }}</h2>
      <p id="delete-description" class="mt-2 break-words text-slate-700">{{ tr(`ตาราง “${deleteTarget?.name ?? ''}” จะถูกลบออกจากบัญชีอย่างถาวร`, `Timetable “${deleteTarget?.name ?? ''}” will be permanently removed from your account.`) }}</p>
      <div class="mt-5 flex justify-end gap-2">
        <button type="button" autofocus class="btn-ghost" @click="deleteDialog.close()">{{ tr('ยกเลิก', 'Cancel') }}</button>
        <button type="button" class="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white hover:bg-red-800" @click="removeSelected">{{ tr('ลบตาราง', 'Delete') }}</button>
      </div>
    </dialog>
  </section>
</template>
