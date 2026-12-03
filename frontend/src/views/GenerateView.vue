<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { Cpu, CheckCircle2, Clock, AlertTriangle } from 'lucide-vue-next'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { useDataset } from '../stores/dataset'
import { useAuth } from '../stores/auth'
import { TYPES, TYPE_KEYS } from '../lib/schema'
import { datasetPayload } from '../lib/savedWorkspace'
import { fetchSchedule, readJson, saveScheduleResult } from '../lib/scheduleResult'

const store = useDataset()
const auth = useAuth()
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
const queuePosition = ref(null)
const queuedAt = ref(null)
const startedAt = ref(null)
const clock = ref(Date.now())
const importIssues = ref([])
const submittedFiles = ref([])
const submitted = ref([])
const cancelling = ref(false)
const seed = 1
let poll, tick, controller, lastRequest, importedDataset
const busy = computed(() => ['importing', 'submitting', 'queued', 'running', 'loadingResult'].includes(status.value))
const changedRules = computed(() => submitted.value.join() !== chosen.value.join())
const queueSeconds = computed(() => queuedAt.value == null ? null : Math.max(0, Math.floor(((startedAt.value ?? clock.value) - queuedAt.value) / 1000)))
const runningSeconds = computed(() => startedAt.value == null ? null : Math.max(0, Math.floor((clock.value - startedAt.value) / 1000)))

function updateTiming(job) {
  queuePosition.value = Number.isInteger(job.queuePosition) ? job.queuePosition : null
  if (job.createdAt && Number.isFinite(Date.parse(job.createdAt))) queuedAt.value = Date.parse(job.createdAt)
  if (job.startedAt && Number.isFinite(Date.parse(job.startedAt))) startedAt.value = Date.parse(job.startedAt)
  else if (job.status === 'running') startedAt.value ??= Date.now()
}

function stop() { clearTimeout(poll); clearInterval(tick) }
onBeforeUnmount(() => { stop(); controller?.abort() })

async function start() {
  if (!store.ready || busy.value || chosen.value.length !== 2) return
  error.value = ''; scheduleId.value = ''; status.value = 'importing'; elapsed.value = 0
  jobId.value = ''
  solver.value = null
  queuePosition.value = null
  queuedAt.value = null
  startedAt.value = null
  importIssues.value = []
  submitted.value = [...chosen.value]
  submittedFiles.value = TYPE_KEYS.map((key) => ({ file: TYPES[key].file, label: TYPES[key].label, count: store.tables[key].rows.length }))
  const signal = (controller = new AbortController()).signal
  const importBody = JSON.stringify(datasetPayload(store.tables))
  const source = store.serverSource
  const t0 = Date.now()
  clock.value = t0
  tick = setInterval(() => {
    clock.value = Date.now()
    elapsed.value = Math.floor((clock.value - t0) / 1000)
  }, 500)
  try {
    const saved = source?.ownerId === auth.user?.id && Number.isInteger(source?.version)
    if (!saved && importedDataset?.body !== importBody) {
      const dataset = await readJson('/api/datasets/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: importBody, signal,
      })
      if (signal.aborted) return
      if (dataset.valid === false || dataset.blockingCount > 0) {
        importIssues.value = (dataset.issues ?? []).filter((issue) => issue.severity === 'error')
        throw new Error('เซิร์ฟเวอร์พบข้อผิดพลาดในข้อมูล กรุณากลับไปตรวจสอบข้อมูล')
      }
      if (!dataset.datasetId || !Number.isInteger(dataset.version)) throw new Error('API ไม่ได้ส่งรหัสและเวอร์ชันชุดข้อมูล')
      importedDataset = { body: importBody, datasetId: dataset.datasetId, datasetVersion: dataset.version }
    }
    const { datasetId, datasetVersion } = saved ? { datasetId: source.id, datasetVersion: source.version } : importedDataset
    const body = JSON.stringify({ datasetId, datasetVersion, rules: submitted.value, seed })
    status.value = 'submitting'
    if (lastRequest?.body !== body) lastRequest = { body, key: crypto.randomUUID() }
    const data = await readJson('/api/solve-jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': lastRequest.key },
      body,
      signal,
    })
    if (typeof data.jobId !== 'string' || !data.jobId) throw new Error('API ไม่ได้ส่งรหัสงาน')
    if (signal.aborted) return
    status.value = data.status === 'running' ? 'running' : 'queued'
    jobId.value = data.jobId
    queuedAt.value = Date.now()
    updateTiming(data)
    poll = setTimeout(() => check(signal), 1500)
  } catch (e) {
    if (signal.aborted) return
    if (['DATASET_NOT_FOUND', 'VERSION_CONFLICT'].includes(e.code)) {
      importedDataset = null
      lastRequest = null
      store.serverSource = null
    }
    stop(); status.value = 'failed'; error.value = `เริ่มจัดตารางไม่ได้ · ${e.message}`
  }
}
const jobPath = () => `/api/solve-jobs/${encodeURIComponent(jobId.value)}`
async function check(signal) {
  try {
    const d = await readJson(jobPath(), { signal, cache: 'no-store' })
    if (signal.aborted) return
    updateTiming(d)
    if (['queued', 'running'].includes(d.status)) {
      status.value = d.status
      poll = setTimeout(() => check(signal), 1500)
      return
    }
    if (!['succeeded', 'failed', 'cancelled'].includes(d.status)) throw new Error('API ส่งสถานะงานไม่ถูกต้อง')
    solver.value = d
    if (d.status === 'succeeded') {
      if (!d.scheduleId) throw new Error('API ไม่ได้ส่งรหัสตาราง')
      status.value = 'loadingResult'
      const result = await fetchSchedule(d.scheduleId, { signal })
      if (signal.aborted) return
      saveScheduleResult({ ...result, id: d.scheduleId, name: result.name || `ตาราง ${d.scheduleId}` })
      scheduleId.value = d.scheduleId
    }
    lastRequest = null
    stop()
    status.value = d.status
    error.value = d.status === 'failed' ? d.error?.message ?? 'จัดตารางไม่สำเร็จ ตรวจเงื่อนไขและลองใหม่' : ''
  } catch (e) {
    if (signal.aborted) return
    stop(); status.value = 'failed'; error.value = `อ่านผลการจัดตารางไม่ได้ · ${e.message}`
  }
}
async function cancel() {
  cancelling.value = true
  try {
    await readJson(`${jobPath()}/cancel`, { method: 'POST', signal: controller.signal })
  } catch (e) {
    if (!controller.signal.aborted && busy.value) error.value = `ยกเลิกไม่ได้ · ${e.message}`
  } finally {
    cancelling.value = false
  }
}
const activity = computed(() => ({
  importing: 'กำลังส่งข้อมูลจากไฟล์ CSV ทั้ง 7 ไฟล์ให้เซิร์ฟเวอร์ตรวจสอบ',
  submitting: 'กำลังส่งชุดข้อมูลและเงื่อนไขที่เลือกเพื่อสร้างงานจัดตาราง',
  queued: 'เซิร์ฟเวอร์รับงานแล้ว กำลังรอให้ตัวจัดตารางเริ่มคำนวณ',
  running: `กำลังหาคาบ ครู และห้องให้แต่ละวิชาที่ลงทะเบียน ตามสิทธิ์การสอนและเงื่อนไข ${submitted.value.join(', ')}`,
  loadingResult: 'คำนวณเสร็จแล้ว กำลังโหลดตารางเรียนจากเซิร์ฟเวอร์',
  succeeded: 'ตารางเรียนพร้อมเปิดดูแล้ว',
})[status.value])
const LABEL = { submitting: 'กำลังส่งงาน', loadingResult: 'กำลังโหลดผล',  idle: 'ยังไม่เริ่ม', importing: 'กำลังบันทึกชุดข้อมูล', queued: 'รอคิว', running: 'กำลังคำนวณ', succeeded: 'สำเร็จ', failed: 'ล้มเหลว', cancelled: 'ยกเลิกแล้ว' }
</script>

<template>
  <div class="workspace">
  <WorkflowHeader title="จัดตารางอัตโนมัติ" description="กำหนดเงื่อนไขพิเศษ 2 ข้อก่อนเริ่มคำนวณ ระบบใช้ข้อบังคับพื้นฐาน H1–H8 ทุกครั้ง" />
  <div class="grid gap-4 xl:grid-cols-[1.3fr_1fr]">

  <section class="card">
    <div class="flex flex-wrap items-center justify-between gap-2"><h2 class="text-lg font-bold">เงื่อนไขพิเศษ</h2><span class="status-chip" :class="chosen.length === 2 ? 'bg-emerald-50 text-primary-700' : 'bg-amber-50 text-amber-800'">เลือกแล้ว {{ chosen.length }}/2</span></div>
    <div class="mt-3 h-2 rounded-full bg-slate-100 overflow-hidden"><div class="h-full rounded-full bg-primary-600" :style="{width: Math.min(chosen.length / 2, 1) * 100 + '%'}"></div></div>
    <label v-for="r in RULES" :key="r.id" class="mt-3 flex cursor-pointer items-center gap-3 rounded-xl border p-4 transition-colors" :class="rules[r.id] ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 hover:bg-slate-50'">
      <span class="icon-tile !size-10 !bg-white border border-slate-200 font-bold">{{ r.id }}</span>
      <span class="min-w-0 flex-1"><span class="font-bold">{{ r.title }}</span><span class="block text-sm text-slate-600">{{ r.desc }}</span></span>
      <input v-model="rules[r.id]" type="checkbox" class="size-5 shrink-0 accent-emerald-700" :disabled="busy || (!rules[r.id] && chosen.length >= 2)" />
    </label>
    <p v-if="chosen.length !== 2" class="mt-2 text-sm text-amber-700">โจทย์ให้จับสลาก 2 ข้อ ตรวจว่าเลือกตรงกับที่กรรมการประกาศ</p>
  </section>

  <section class="card self-start">
    <div class="flex items-center gap-3"><span class="icon-tile"><Cpu class="size-6" /></span><div><h2 class="text-lg font-bold">การประมวลผล</h2><p class="text-sm text-slate-500">ติดตามสถานะจากตัวจัดตาราง</p></div></div>
    <div class="mt-4 flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <CheckCircle2 v-if="status === 'succeeded'" class="size-7 text-primary-700" /><AlertTriangle v-else-if="status === 'failed'" class="size-7 text-red-600" /><Clock v-else class="size-7 text-slate-500" :class="{ 'motion-safe:animate-pulse': busy }" />
      <div><div role="status" aria-atomic="true"><p class="font-bold">{{ LABEL[status] }}</p><p v-if="activity" class="mt-1 text-sm text-slate-700">{{ activity }}</p></div><p v-if="status !== 'idle'" class="text-sm text-slate-500">เวลารวม {{ elapsed }} วินาที</p></div>
    </div>
    <details v-if="submittedFiles.length" class="mt-3 rounded-lg border border-slate-200 px-3 py-2 text-sm">
      <summary class="cursor-pointer font-semibold">ข้อมูลที่ใช้ในงานนี้ · {{ submittedFiles.length }} ไฟล์</summary>
      <ul class="mt-2 divide-y divide-slate-100">
        <li v-for="item in submittedFiles" :key="item.file" class="flex flex-wrap justify-between gap-2 py-1">
          <span>{{ item.label }} · {{ item.file }}</span><span>{{ item.count }} แถว</span>
        </li>
      </ul>
    </details>
    <div class="mt-4 flex flex-wrap items-center gap-3">
      <button class="btn" :disabled="!store.ready || busy || cancelling || chosen.length !== 2" @click="start">{{ status === 'failed' ? 'ลองใหม่' : 'เริ่มจัดตาราง' }}</button>
      <button v-if="jobId && ['queued', 'running'].includes(status)" class="btn-ghost" :disabled="cancelling" @click="cancel">ยกเลิก</button>
    </div>
    <p v-if="!store.ready" class="mt-2 text-sm text-amber-700">ต้องนำเข้าครบ 7 ไฟล์และไม่มีข้อผิดพลาดก่อน <RouterLink to="/validate" class="underline">ตรวจสอบข้อมูล</RouterLink></p>
    <p v-if="status === 'queued' && queuePosition > 0" class="mt-2 text-sm text-slate-700">ลำดับคิว {{ queuePosition }} · รอมา {{ queueSeconds }} วินาที</p>
    <p v-else-if="status === 'queued' && queueSeconds != null" class="mt-2 text-sm text-slate-700">รอเริ่มคำนวณ {{ queueSeconds }} วินาที</p>
    <p v-if="status === 'running' && runningSeconds != null" class="mt-2 text-sm text-slate-700">รอคิว {{ queueSeconds }} วินาที · กำลังคำนวณ {{ runningSeconds }} วินาที</p>
    <ActionModal v-if="error" error>{{ error }}</ActionModal>
    <p v-if="solver?.solverStatus" class="mt-2">ผลจากตัวจัดตาราง <strong>{{ solver.solverStatus }}</strong></p>
    <p v-if="Number.isFinite(solver?.elapsedMs)" class="mt-1 text-sm text-slate-600">เวลาคำนวณจากเซิร์ฟเวอร์ {{ (solver.elapsedMs / 1000).toFixed(2) }} วินาที</p>
    <ul v-if="solver?.diagnosis?.length || importIssues.length" class="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
      <li v-for="(item, index) in [...importIssues, ...(solver?.diagnosis ?? [])]" :key="index">{{ item.message ?? item }}<span v-if="item.fix"> · {{ item.fix }}</span></li>
    </ul>
    <RouterLink v-if="importIssues.length" to="/validate" class="mt-2 inline-block text-primary-700 underline">กลับไปตรวจสอบข้อมูล</RouterLink>
    <p v-if="submitted.length" class="mt-1 text-sm text-slate-600">เงื่อนไขที่ส่ง {{ submitted.join(', ') }} · Seed {{ solver?.seed ?? seed }}</p>
    <p v-if="scheduleId && changedRules" class="mt-2 text-sm text-amber-700">ตารางนี้ใช้เงื่อนไขชุดก่อนหน้า กดเริ่มจัดตารางเพื่อใช้ชุดที่เลือกใหม่</p>
    <RouterLink v-if="status === 'succeeded'" :to="{ path: '/timetable', query: { scheduleId } }" class="btn mt-3">ดูตารางเรียน</RouterLink>
  </section>
  </div>
  </div>
</template>
