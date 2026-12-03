<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useDataset } from '../stores/dataset'
import { useAuth } from '../stores/auth'
import { downloadBlob } from '../lib/csv'
import { readJson, saveScheduleResult, scheduleResult } from '../lib/scheduleResult'
import { datasetPayload, makeBackup, normalizeDraft, postJson, readBackup } from '../lib/savedWorkspace'

const store = useDataset()
const auth = useAuth()
const router = useRouter()
const controller = new AbortController()
const datasets = ref([])
const schedules = ref([])
const datasetName = ref('')
const scheduleName = ref(scheduleResult.value?.name ?? '')
const pending = ref('')
const notice = ref('')
const error = ref('')
const candidate = ref(null)
const sections = computed(() => [
  { key: 'datasets', title: 'ชุดข้อมูลที่บันทึกไว้', items: datasets.value.filter((item) => item.saved) },
  { key: 'schedules', title: 'ตารางเรียนที่บันทึกไว้', items: schedules.value.filter((item) => item.saved) },
])
const canBackup = computed(() => Object.keys(store.tables).length > 0 || Boolean(scheduleResult.value))
const signal = controller.signal

async function run(label, action) {
  if (pending.value) return
  pending.value = label
  error.value = ''
  notice.value = ''
  try { await action() }
  catch (cause) { if (!signal.aborted) error.value = cause instanceof SyntaxError ? 'อ่าน JSON ไม่ได้ กรุณาเลือกไฟล์สำรองที่ถูกต้อง' : cause.message }
  finally { pending.value = '' }
}

async function refreshLibrary() {
  const requests = await Promise.allSettled([
    readJson('/api/datasets', { signal }),
    readJson('/api/schedules', { signal }),
  ])
  if (signal.aborted) return
  if (requests[0].status === 'fulfilled') datasets.value = requests[0].value.datasets ?? []
  if (requests[1].status === 'fulfilled') schedules.value = requests[1].value.schedules ?? []
  if (requests.some((request) => request.status === 'rejected')) throw new Error('โหลดรายการบน Server ได้ไม่ครบ กรุณาลองโหลดอีกครั้ง')
}
onMounted(() => run('กำลังโหลดรายการ…', refreshLibrary))
onBeforeUnmount(() => controller.abort())

function setDatasetSource(id, version) {
  store.serverSource = { id, version, ownerId: auth.user.id }
}

function upsert(items, item) {
  return [item, ...items.filter((existing) => existing.id !== item.id)]
}

function saveDataset() {
  const name = datasetName.value.trim()
  if (!store.ready || !name) return
  return run('กำลังบันทึกชุดข้อมูล…', async () => {
    const imported = await postJson('/api/datasets/import', datasetPayload(store.tables, name), { signal })
    if (!imported.datasetId || !Number.isInteger(imported.version)) throw new Error('Server ไม่ได้ส่งรหัสและเวอร์ชันชุดข้อมูล')
    if (imported.valid === false) throw new Error('Server พบข้อผิดพลาดในชุดข้อมูล กรุณากลับไปตรวจสอบข้อมูล')
    const saved = await postJson(`/api/datasets/${encodeURIComponent(imported.datasetId)}/save`, { name }, { signal })
    if (signal.aborted) return
    setDatasetSource(imported.datasetId, imported.version)
    datasets.value = upsert(datasets.value, saved)
    datasetName.value = ''
    notice.value = 'บันทึกชุดข้อมูลบน Server แล้ว'
  })
}

function saveSchedule() {
  const name = scheduleName.value.trim()
  const current = scheduleResult.value
  if (!current?.id || !name) return
  return run('กำลังบันทึกตาราง…', async () => {
    const saved = await postJson(`/api/schedules/${encodeURIComponent(current.id)}/save`, { name }, { signal })
    if (signal.aborted) return
    saveScheduleResult({ ...current, name: saved.name || name })
    schedules.value = upsert(schedules.value, saved)
    notice.value = 'บันทึกตารางบน Server แล้ว'
  })
}

function openDataset(id) {
  if (Object.keys(store.tables).length && !window.confirm('เปิดชุดข้อมูลนี้แทนร่างที่กำลังใช้อยู่หรือไม่')) return
  return run('กำลังเปิดชุดข้อมูล…', async () => {
    const detail = await readJson(`/api/datasets/${encodeURIComponent(id)}`, { signal })
    const parsed = normalizeDraft({ tables: detail.tables, log: detail.cleaningLog })
    if (signal.aborted) return
    store.replaceDraft(parsed.tables, parsed.log)
    setDatasetSource(id, detail.version)
    await router.push('/validate')
  })
}

function backup() {
  return run('กำลังสร้างไฟล์สำรอง…', () => {
    const data = makeBackup({ tables: store.tables, log: store.log }, scheduleResult.value)
    downloadBlob('ai60-backup.json', new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    notice.value = 'สร้างไฟล์สำรอง JSON แล้ว'
  })
}

function selectBackup(event) {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file) return
  candidate.value = null
  return run('กำลังตรวจไฟล์สำรอง…', async () => {
    const data = await readBackup(file)
    if (!signal.aborted) candidate.value = { filename: file.name, ...data }
  })
}

function restore() {
  if (!candidate.value || pending.value) return
  const { draft, schedule } = candidate.value
  if (draft) store.replaceDraft(draft.tables, draft.log)
  if (schedule) {
    saveScheduleResult(schedule)
    scheduleName.value = schedule.name
  }
  candidate.value = null
  notice.value = 'กู้คืนข้อมูลในเบราว์เซอร์แล้ว'
}
</script>

<template>
  <div class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-2xl font-bold">คลังข้อมูลและตาราง</h1>
      <p class="mt-1 text-slate-600">เปิดชุดข้อมูลและตารางที่บันทึกไว้ในบัญชีของคุณ</p>
    </div>
    <button class="btn-ghost" type="button" :disabled="!!pending" @click="run('กำลังโหลดรายการ…', refreshLibrary)">โหลดรายการใหม่</button>
  </div>
  <p v-if="pending || notice" class="mt-3 text-sm text-primary-900" role="status">{{ pending || notice }}</p>
  <p v-if="error" class="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{{ error }}</p>

  <div class="mt-5 grid gap-4 lg:grid-cols-2">
    <section v-for="section in sections" :key="section.key" class="card">
      <h2 class="text-lg font-semibold">{{ section.title }}</h2>
      <form v-if="section.key === 'datasets'" class="mt-4" @submit.prevent="saveDataset">
        <label for="library-dataset-name" class="block text-sm font-semibold">ชื่อชุดข้อมูลปัจจุบัน</label>
        <div class="mt-1 flex flex-wrap gap-2">
          <input id="library-dataset-name" v-model="datasetName" required maxlength="120" class="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2" />
          <button type="submit" class="btn" :disabled="!!pending || !store.ready || !datasetName.trim()">บันทึกชุดใหม่</button>
        </div>
        <p v-if="!store.ready" class="mt-2 text-sm text-slate-600">นำเข้า CSV ครบ 7 ไฟล์และตรวจให้ผ่านก่อนบันทึก</p>
      </form>
      <form v-else class="mt-4" @submit.prevent="saveSchedule">
        <label for="library-schedule-name" class="block text-sm font-semibold">ชื่อตารางที่เปิดอยู่</label>
        <div class="mt-1 flex flex-wrap gap-2">
          <input id="library-schedule-name" v-model="scheduleName" required maxlength="120" class="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2" />
          <button type="submit" class="btn" :disabled="!!pending || !scheduleResult?.id || !scheduleName.trim()">บันทึกตารางนี้</button>
        </div>
        <p v-if="!scheduleResult?.id" class="mt-2 text-sm text-slate-600">จัดตารางหรือเปิดผลจาก Server ก่อนบันทึก</p>
      </form>
      <p v-if="!section.items.length" class="mt-4 border-t border-slate-200 pt-3 text-sm text-slate-600">ยังไม่มีรายการที่บันทึกไว้</p>
      <ul v-else class="mt-4 divide-y divide-slate-200 border-t border-slate-200">
        <li v-for="item in section.items" :key="item.id" class="flex items-center justify-between gap-3 py-3">
          <div class="min-w-0">
            <p class="break-words font-semibold">{{ item.name }}</p>
            <p class="text-sm text-slate-600">{{ section.key === 'datasets' ? `เวอร์ชัน ${item.version}` : `${item.totalPeriods} คาบ` }}</p>
          </div>
          <button v-if="section.key === 'datasets'" class="btn-ghost shrink-0 !px-3 !py-1.5" type="button" :disabled="!!pending" :aria-label="`เปิด ${item.name}`" @click="openDataset(item.id)">เปิด</button>
          <RouterLink v-else class="btn-ghost shrink-0 !px-3 !py-1.5" :aria-label="`เปิด ${item.name}`" :to="{ path: '/timetable', query: { scheduleId: item.id } }">เปิด</RouterLink>
        </li>
      </ul>
    </section>
  </div>

  <section class="card mt-4">
    <h2 class="text-lg font-semibold">สำรองและกู้คืน JSON</h2>
    <p class="mt-1 text-sm text-slate-600">สำรองร่าง CSV บันทึกการแก้ไข และตารางที่เปิดอยู่ การกู้คืนมีผลในเบราว์เซอร์นี้</p>
    <div class="mt-3 flex flex-wrap gap-2">
      <button type="button" class="btn-ghost" :disabled="!!pending || !canBackup" @click="backup">ดาวน์โหลดไฟล์สำรอง</button>
      <label class="btn-ghost cursor-pointer focus-within:outline-2 focus-within:outline-emerald-700">
        เลือกไฟล์ JSON เพื่อกู้คืน
        <input class="sr-only" type="file" accept=".json,application/json" :disabled="!!pending" @change="selectBackup" />
      </label>
    </div>
    <div v-if="candidate" class="mt-4 border-t border-slate-200 pt-3">
      <p class="break-words font-semibold">{{ candidate.filename }}</p>
      <p class="mt-1 text-sm text-slate-600">กู้คืนแล้วจะแทนที่ {{ [candidate.draft && 'ร่างข้อมูล', candidate.schedule && 'ตารางที่เปิดอยู่'].filter(Boolean).join('และ') }}</p>
      <div class="mt-3 flex gap-2">
        <button type="button" class="btn" @click="restore">ยืนยันกู้คืน</button>
        <button type="button" class="btn-ghost" @click="candidate = null">ยกเลิก</button>
      </div>
    </div>
  </section>
</template>
