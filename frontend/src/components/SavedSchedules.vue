<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { readJson, saveScheduleResult, scheduleResult } from '../lib/scheduleResult'
import { postJson } from '../lib/savedWorkspace'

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
  return run('กำลังโหลดตารางที่บันทึกไว้…', async () => {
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
  return run('กำลังบันทึกตาราง…', async () => {
    const saved = await postJson(`/api/schedules/${encodeURIComponent(id)}/save`, { name: title }, options)
    const current = scheduleResult.value
    if (options.signal.aborted) return
    if (current?.id === id) saveScheduleResult({ ...current, name: saved.name || title })
    schedules.value = [saved, ...schedules.value.filter((item) => item.id !== saved.id)]
    notice.value = 'บันทึกตารางแล้ว'
  })
}
</script>

<template>
  <section class="card" aria-labelledby="saved-schedules-heading">
    <h2 id="saved-schedules-heading" class="text-lg font-bold">ตารางเรียนที่บันทึกไว้</h2>
    <form v-if="scheduleResult?.id" class="mt-3" @submit.prevent="save">
      <label for="saved-schedule-name" class="block text-sm font-semibold">ชื่อตารางที่เปิดอยู่</label>
      <div class="mt-1 flex flex-wrap gap-2">
        <input id="saved-schedule-name" v-model="name" class="min-w-40 flex-1 rounded-lg border border-slate-300 px-3 py-2" required maxlength="120" />
        <button type="submit" class="btn" :disabled="!!pending || !name.trim()">บันทึกตารางนี้</button>
      </div>
    </form>
    <ul v-if="schedules.length" class="mt-3 divide-y divide-slate-200 border-t border-slate-200">
      <li v-for="item in schedules" :key="item.id" class="flex items-center justify-between gap-3 py-2">
        <span class="min-w-0 break-words font-semibold">{{ item.name }} <span class="text-sm font-normal text-slate-600">· {{ item.totalPeriods }} คาบ</span></span>
        <RouterLink class="btn-ghost shrink-0 !px-3 !py-1.5" :aria-label="`เปิด ${item.name}`" :to="{ path: '/timetable', query: { scheduleId: item.id } }">เปิด</RouterLink>
      </li>
    </ul>
    <p v-else-if="!pending && !error" class="mt-2 text-sm text-slate-600">ยังไม่มีตารางที่บันทึกไว้</p>
    <p v-if="pending || notice" role="status" class="mt-2 text-sm text-primary-900">{{ pending || notice }}</p>
    <p v-if="error" role="alert" class="mt-2 text-sm text-red-700">{{ error }} <button type="button" class="underline" :disabled="!!pending" @click="refresh">โหลดรายการใหม่</button></p>
  </section>
</template>
