<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { useDataset } from '../stores/dataset'
import { fetchSchedule, inputTables, readJson, saveScheduleResult } from '../lib/scheduleResult'

const store = useDataset()
const RULES = [
  { id: 'A', title: 'ประเภทห้อง', desc: 'practice = 0 ใช้ห้อง Theory, practice > 0 ใช้ห้อง Lab (ยกเว้น HR01, ACT01)' },
  { id: 'B', title: 'ประชุมหัวหน้า', desc: 'ครู Leader ห้ามสอนวันอังคาร คาบ 8' },
  { id: 'C', title: 'โฮมรูม', desc: 'HR01 1 คาบต่อกลุ่ม สอนโดยครูที่ปรึกษาของกลุ่ม' },
  { id: 'D', title: 'กิจกรรม', desc: 'ACT01 2 คาบ วันพุธ คาบ 8–9 ติดกัน ครูและห้องเดิม' },
  { id: 'E', title: 'ปฏิบัติต่อเนื่อง', desc: 'วิชาที่มีปฏิบัติ (ยกเว้น ACT01) จัด theory + practice ติดกัน ไม่ข้ามพัก ครูและห้องเดิม' },
]
const rules = ref({ A: false, B: false, C: false, D: false, E: false })
const chosen = computed(() => RULES.filter((r) => rules.value[r.id]).map((r) => r.id))

const status = ref('idle') // idle | queued | running | succeeded | failed | cancelled
const jobId = ref('')
const scheduleId = ref('')
const error = ref('')
const elapsed = ref(0)
const solver = ref(null)
const submitted = ref([])
const cancelling = ref(false)
const seed = 1
let poll, tick, controller, lastRequest
const busy = computed(() => ['queued', 'running'].includes(status.value))
const changedRules = computed(() => submitted.value.join() !== chosen.value.join())

function stop() { clearTimeout(poll); clearInterval(tick) }
onBeforeUnmount(() => { stop(); controller?.abort() })

async function start() {
  if (!store.ready || busy.value || chosen.value.length !== 2) return
  error.value = ''; scheduleId.value = ''; status.value = 'queued'; elapsed.value = 0
  jobId.value = ''
  solver.value = null
  submitted.value = [...chosen.value]
  const signal = (controller = new AbortController()).signal
  const body = JSON.stringify({ rules: rules.value, seed, tables: inputTables(store) })
  const t0 = Date.now()
  tick = setInterval(() => (elapsed.value = Math.floor((Date.now() - t0) / 1000)), 500)
  try {
    if (lastRequest?.body !== body) lastRequest = { body, key: crypto.randomUUID() }
    const data = await readJson('/api/solve-jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': lastRequest.key },
      body,
      signal,
    })
    if (typeof data.jobId !== 'string' || !data.jobId) throw new Error('API ไม่ได้ส่งรหัสงาน')
    jobId.value = data.jobId
    poll = setTimeout(() => check(signal), 1500)
  } catch (e) {
    if (signal.aborted) return
    stop(); status.value = 'failed'; error.value = `เริ่มจัดตารางไม่ได้ · ${e.message}`
  }
}
const jobPath = () => `/api/solve-jobs/${encodeURIComponent(jobId.value)}`
async function check(signal) {
  try {
    const d = await readJson(jobPath(), { signal })
    if (signal.aborted) return
    if (['queued', 'running'].includes(d.status)) {
      status.value = d.status
      poll = setTimeout(() => check(signal), 1500)
      return
    }
    if (!['succeeded', 'failed', 'cancelled'].includes(d.status)) throw new Error('API ส่งสถานะงานไม่ถูกต้อง')
    solver.value = d
    if (d.status === 'succeeded') {
      if (!d.scheduleId) throw new Error('API ไม่ได้ส่งรหัสตาราง')
      const result = await fetchSchedule(d.scheduleId, { signal })
      if (signal.aborted) return
      const request = JSON.parse(lastRequest.body)
      saveScheduleResult({ ...result, id: d.scheduleId, rules: request.rules, tables: request.tables, name: `ตาราง ${d.scheduleId}` })
      scheduleId.value = d.scheduleId
    }
    lastRequest = null
    stop()
    status.value = d.status
    error.value = d.status === 'failed' ? d.reason ?? d.error?.message ?? 'จัดตารางไม่สำเร็จ ตรวจเงื่อนไขและลองใหม่' : ''
  } catch (e) {
    if (signal.aborted) return
    stop(); status.value = 'failed'; error.value = `อ่านผลการจัดตารางไม่ได้ · ${e.message}`
  }
}
async function cancel() {
  cancelling.value = true
  try {
    const response = await fetch(`${jobPath()}/cancel`, { method: 'POST', signal: controller.signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
  } catch (e) {
    if (!controller.signal.aborted && busy.value) error.value = `ยกเลิกไม่ได้ · ${e.message}`
  } finally {
    cancelling.value = false
  }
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
      <button class="btn" :disabled="!store.ready || busy || cancelling || chosen.length !== 2" @click="start">{{ status === 'failed' ? 'ลองใหม่' : 'เริ่มจัดตาราง' }}</button>
      <button v-if="busy" class="btn-ghost" :disabled="!jobId || cancelling" @click="cancel">ยกเลิก</button>
      <span class="font-semibold">สถานะ: {{ LABEL[status] }}</span>
      <span v-if="status !== 'idle'" class="text-slate-500">{{ elapsed }} วินาที</span>
    </div>
    <p v-if="!store.ready" class="mt-2 text-sm text-amber-700">ต้องนำเข้าครบ 7 ไฟล์และไม่มีข้อผิดพลาดก่อน</p>
    <p v-if="error" class="mt-2 rounded-lg bg-red-50 px-3 py-2 text-red-700" role="alert">{{ error }}</p>
    <p v-if="solver?.solverStatus" class="mt-2">ผลจากตัวจัดตาราง <strong>{{ solver.solverStatus }}</strong></p>
    <p v-if="Number.isFinite(solver?.solveMs)" class="mt-1 text-sm text-slate-600">เวลาคำนวณจากเซิร์ฟเวอร์ {{ (solver.solveMs / 1000).toFixed(2) }} วินาที</p>
    <p v-if="submitted.length" class="mt-1 text-sm text-slate-600">เงื่อนไขที่ส่ง {{ submitted.join(', ') }} · Seed {{ solver?.seed ?? seed }}<span v-if="Number.isFinite(solver?.timeLimitSeconds)"> · จำกัดเวลา {{ solver.timeLimitSeconds }} วินาที</span></p>
    <p v-if="scheduleId && changedRules" class="mt-2 text-sm text-amber-700">ตารางนี้ใช้เงื่อนไขชุดก่อนหน้า กดเริ่มจัดตารางเพื่อใช้ชุดที่เลือกใหม่</p>
    <RouterLink v-if="status === 'succeeded'" :to="{ path: '/timetable', query: { scheduleId } }" class="btn mt-3">ดูตารางเรียน</RouterLink>
  </section>
  <details class="card mt-4">
    <summary class="cursor-pointer font-semibold">วิธีรันซ้ำ</summary>
    <p class="mt-2 text-sm text-slate-600">ใช้ CSV ฉบับเดียวกันทั้ง 7 ไฟล์ เลือกเงื่อนไขคู่เดิม แล้วกดเริ่มจัดตาราง ระบบส่ง Seed {{ seed }} ทุกครั้ง หากต้องการเปรียบเทียบผล ให้ใช้ตัวจัดตารางเวอร์ชันและค่าเวลาจำกัดเดียวกัน</p>
  </details>
</template>
