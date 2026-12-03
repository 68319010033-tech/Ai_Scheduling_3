<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { useDataset } from '../stores/dataset'

const store = useDataset()
const RULES = [
  { id: 'A', title: 'ประเภทห้อง', desc: 'practice = 0 ใช้ห้อง Theory, practice > 0 ใช้ห้อง Lab (ยกเว้น HR01, ACT01)' },
  { id: 'B', title: 'ประชุมหัวหน้า', desc: 'ครู Leader ห้ามสอนวันอังคาร คาบ 8' },
  { id: 'C', title: 'โฮมรูม', desc: 'HR01 1 คาบต่อกลุ่ม สอนโดยครูที่ปรึกษาของกลุ่ม' },
  { id: 'D', title: 'กิจกรรม', desc: 'ACT01 2 คาบ วันพุธ คาบ 8–9 ติดกัน ครูและห้องเดิม' },
  { id: 'E', title: 'ปฏิบัติต่อเนื่อง', desc: 'theory + practice เป็นบล็อกเดียว คาบติดกัน ไม่ข้ามพัก ครูและห้องเดิม' },
]
const rules = ref({ A: false, B: false, C: false, D: false, E: false })
const chosen = computed(() => RULES.filter((r) => rules.value[r.id]).map((r) => r.id))

const status = ref('idle') // idle | queued | running | succeeded | failed | cancelled
const jobId = ref('')
const scheduleId = ref('')
const error = ref('')
const elapsed = ref(0)
let poll, tick, t0
const busy = computed(() => ['queued', 'running'].includes(status.value))

function stop() { clearInterval(poll); clearInterval(tick) }
onBeforeUnmount(stop)

async function start() {
  error.value = ''; scheduleId.value = ''; status.value = 'queued'; elapsed.value = 0
  try {
    const res = await fetch('/api/solve-jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        rules: rules.value,
        seed: 1,
        tables: Object.fromEntries(Object.entries(store.tables).map(([k, t]) => [k, t.rows])),
      }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`)
    jobId.value = data.jobId
    t0 = Date.now()
    tick = setInterval(() => (elapsed.value = Math.floor((Date.now() - t0) / 1000)), 500)
    poll = setInterval(check, 1500)
  } catch (e) {
    status.value = 'failed'; error.value = e.message
  }
}
async function check() {
  try {
    const d = await (await fetch(`/api/solve-jobs/${jobId.value}`)).json()
    status.value = d.status
    if (['succeeded', 'failed', 'cancelled'].includes(d.status)) {
      stop(); scheduleId.value = d.scheduleId ?? ''
      if (d.status === 'failed') error.value = d.error?.message ?? 'จัดตารางไม่สำเร็จ'
    }
  } catch (e) { stop(); status.value = 'failed'; error.value = e.message }
}
async function cancel() {
  await fetch(`/api/solve-jobs/${jobId.value}/cancel`, { method: 'POST' }).catch(() => {})
}
const LABEL = { idle: 'ยังไม่เริ่ม', queued: 'รอคิว', running: 'กำลังคำนวณ', succeeded: 'สำเร็จ', failed: 'ล้มเหลว', cancelled: 'ยกเลิกแล้ว' }
</script>

<template>
  <h1 class="text-2xl font-bold">จัดตารางอัตโนมัติ</h1>
  <p class="text-slate-600">เลือกเงื่อนไขพิเศษตามที่กรรมการจับสลาก (เงื่อนไขพื้นฐาน H1–H8 ใช้ทุกครั้ง)</p>

  <section class="card mt-4">
    <h2 class="text-lg font-semibold">เงื่อนไขพิเศษ (เลือกแล้ว {{ chosen.length }}/2)</h2>
    <label v-for="r in RULES" :key="r.id" class="mt-2 flex cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-slate-50">
      <input v-model="rules[r.id]" type="checkbox" class="mt-1.5 h-4 w-4 accent-emerald-700" :disabled="busy" />
      <span><span class="font-semibold">{{ r.id }} · {{ r.title }}</span><span class="block text-sm text-slate-500">{{ r.desc }}</span></span>
    </label>
    <p v-if="chosen.length !== 2" class="mt-2 text-sm text-amber-700">โจทย์ให้จับสลาก 2 ข้อ ตรวจว่าเลือกตรงกับที่กรรมการประกาศ</p>
  </section>

  <section class="card mt-4" aria-live="polite">
    <div class="flex flex-wrap items-center gap-3">
      <button class="btn" :disabled="!store.ready || busy" @click="start">เริ่มจัดตาราง</button>
      <button v-if="busy" class="btn-ghost" @click="cancel">ยกเลิก</button>
      <span class="font-semibold">สถานะ: {{ LABEL[status] }}</span>
      <span v-if="status !== 'idle'" class="text-slate-500">{{ elapsed }} วินาที</span>
    </div>
    <p v-if="!store.ready" class="mt-2 text-sm text-amber-700">ต้องนำเข้าครบ 7 ไฟล์และไม่มีข้อผิดพลาดก่อน</p>
    <p v-if="error" class="mt-2 rounded-lg bg-red-50 px-3 py-2 text-red-700" role="alert">{{ error }}</p>
    <RouterLink v-if="status === 'succeeded'" :to="{ path: '/timetable', query: { scheduleId } }" class="btn mt-3">ดูตารางเรียน</RouterLink>
  </section>
</template>