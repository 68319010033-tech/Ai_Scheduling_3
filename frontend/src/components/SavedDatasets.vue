<script setup>
import { useTemplateRef } from 'vue'
const confirmation = useTemplateRef('confirmation')
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useDataset } from '../stores/dataset'
import { useAuth } from '../stores/auth'
import { readJson } from '../lib/scheduleResult'
import { datasetPayload, normalizeDraft, postJson } from '../lib/savedWorkspace'

const store = useDataset()
const auth = useAuth()
const controller = new AbortController()
const options = { signal: controller.signal }
const datasets = ref([])
const name = ref('')
const selected = ref('')
const pending = ref('')
const notice = ref('')
const error = ref('')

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
  return run('กำลังโหลดชุดข้อมูล…', async () => {
    const data = await readJson('/api/datasets', options)
    datasets.value = (data.datasets ?? []).filter((item) => item.saved)
  })
}
onMounted(refresh)
onBeforeUnmount(() => controller.abort())
watch(() => store.serverSource, (source) => { if (!source) selected.value = '' })

function save() {
  const title = name.value.trim()
  if (!store.ready || !title) return
  return run('กำลังบันทึกชุดข้อมูล…', async () => {
    const payload = datasetPayload(store.tables, title)
    const original = JSON.stringify(payload)
    const result = await postJson('/api/datasets/import', payload, options)
    if (!result.datasetId || !Number.isInteger(result.version)) throw new Error('เซิร์ฟเวอร์ไม่ได้ส่งรหัสและเวอร์ชันชุดข้อมูล')
    if (result.valid === false) throw new Error('เซิร์ฟเวอร์พบข้อผิดพลาดในข้อมูล กรุณาตรวจสอบก่อนบันทึก')
    const saved = await postJson(`/api/datasets/${encodeURIComponent(result.datasetId)}/save`, { name: title }, options)
    datasets.value = [saved, ...datasets.value.filter((item) => item.id !== saved.id)]
    if (store.ready && original === JSON.stringify(datasetPayload(store.tables, title))) {
      store.serverSource = { id: result.datasetId, version: result.version, ownerId: auth.user.id }
      selected.value = result.datasetId
    }
    name.value = ''
    notice.value = 'บันทึกชุดข้อมูลแล้ว'
  })
}

async function open() {
  const id = selected.value
  if (!id || pending.value) return
  if (Object.keys(store.tables).length && !await confirmation.value.ask('เปิดชุดข้อมูลนี้แทนร่างที่กำลังตรวจอยู่หรือไม่', 'เปิดชุดข้อมูล')) return
  return run('กำลังเปิดชุดข้อมูล…', async () => {
    const detail = await readJson(`/api/datasets/${encodeURIComponent(id)}`, options)
    const { tables, log } = normalizeDraft({ tables: detail.tables, log: detail.cleaningLog })
    if (options.signal.aborted) return
    store.replaceDraft(tables, log)
    store.serverSource = { id, version: detail.version, ownerId: auth.user.id }
    name.value = ''
    notice.value = 'เปิดชุดข้อมูลแล้ว'
  })
}
async function removeSelected() {
  const item = datasets.value.find((dataset) => dataset.id === selected.value)
  if (!item || pending.value) return
  if (!await confirmation.value.ask(`ลบชุดข้อมูล “${item.name}” ออกจากรายการที่บันทึกไว้หรือไม่`, 'ลบชุดข้อมูล')) return
  return run('กำลังลบชุดข้อมูล…', async () => {
    await readJson(`/api/datasets/${encodeURIComponent(item.id)}`, { ...options, method: 'DELETE' })
    datasets.value = datasets.value.filter((dataset) => dataset.id !== item.id)
    if (store.serverSource?.id === item.id) store.serverSource = null
    selected.value = ''
    notice.value = 'ลบชุดข้อมูลแล้ว'
  })
}
</script>

<template>
  <ActionModal ref="confirmation" />
  <section class="card" aria-labelledby="saved-datasets-heading">
    <h2 id="saved-datasets-heading" class="text-lg font-bold">ชุดข้อมูลที่บันทึกไว้</h2>
    <form v-if="store.ready" class="mt-3" @submit.prevent="save">
      <label for="saved-dataset-name" class="block text-sm font-semibold">ชื่อชุดข้อมูลปัจจุบัน</label>
      <div class="mt-1 flex flex-wrap gap-2">
        <input id="saved-dataset-name" v-model="name" class="min-w-40 flex-1 rounded-lg border border-slate-300 px-3 py-2" required maxlength="120" />
        <button type="submit" class="btn" :disabled="!!pending || !name.trim()">บันทึกชุดใหม่</button>
      </div>
    </form>
    <div v-if="datasets.length" class="mt-3">
      <label for="saved-dataset-select" class="block text-sm font-semibold">เลือกชุดข้อมูลเดิม</label>
      <div class="mt-1 flex flex-wrap gap-2">
        <select id="saved-dataset-select" v-model="selected" :disabled="!!pending" class="min-w-40 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2">
          <option value="">เลือกชุดข้อมูล</option>
          <option v-for="item in datasets" :key="item.id" :value="item.id">{{ item.name }} · เวอร์ชัน {{ item.version }}</option>
        </select>
        <button type="button" class="btn-ghost" :disabled="!!pending || !selected" @click="open">เปิดชุดข้อมูล</button>
        <button type="button" class="btn-ghost text-red-700" :disabled="!!pending || !selected" @click="removeSelected">ลบชุดข้อมูล</button>
      </div>
    </div>
    <p v-else-if="!pending && !error" class="mt-2 text-sm text-slate-600">ยังไม่มีชุดข้อมูลที่บันทึกไว้</p>
    <p v-if="pending || notice" role="status" class="mt-2 text-sm text-primary-900">{{ pending || notice }}</p>
    <ActionModal v-if="error" error>{{ error }} <button type="button" class="underline" :disabled="!!pending" @click="refresh">โหลดรายการใหม่</button></ActionModal>
  </section>
</template>
