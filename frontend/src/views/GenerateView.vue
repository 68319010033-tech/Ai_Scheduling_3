<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { Cpu, CheckCircle2, Clock, AlertTriangle, Dices, RotateCcw } from 'lucide-vue-next'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import CustomConstraintsEditor from '../components/CustomConstraintsEditor.vue'
import { useDataset } from '../stores/dataset'
import { useAuth } from '../stores/auth'
import { TYPES, TYPE_KEYS } from '../lib/schema'
import { datasetPayload } from '../lib/savedWorkspace'
import { fetchSchedule, readJson, saveScheduleResult } from '../lib/scheduleResult'
import { ruleDesc, ruleHeading, tr, typeLabel } from '../lib/preferences'

const store = useDataset()
const auth = useAuth()
const RULE_CODES = ['A', 'B', 'C', 'D', 'E']
const RULES = computed(() => RULE_CODES.map((id) => ({ id, title: ruleHeading(id), desc: ruleDesc(id) })))
const rules = ref({ A: false, B: false, C: false, D: false, E: false })
const chosen = computed(() => RULE_CODES.filter((id) => rules.value[id]))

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
const submittedConstraintsSig = ref('')
const SEED_MIN = 0
const SEED_MAX = 2147483647
const seedMode = ref('fixed') // 'fixed' | 'random'
const seedInput = ref('1')
const submittedSeedSig = ref('')
const cancelling = ref(false)
let poll, tick, controller, lastRequest, importedDataset
const busy = computed(() => ['importing', 'submitting', 'queued', 'running', 'loadingResult'].includes(status.value))

const parsedSeed = computed(() => {
  if (seedMode.value === 'random') {
    return { valid: true, value: 'random', error: '' }
  }
  const raw = String(seedInput.value ?? '').trim()
  if (raw === '') {
    return { valid: true, value: 1, error: '' }
  }
  if (!/^-?\d+$/.test(raw)) {
    return {
      valid: false,
      value: null,
      error: tr('ค่า Seed ต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง 2,147,483,647', 'Seed must be an integer between 0 and 2,147,483,647'),
    }
  }
  const num = Number(raw)
  if (!Number.isSafeInteger(num) || num < SEED_MIN || num > SEED_MAX) {
    return {
      valid: false,
      value: null,
      error: tr('ค่า Seed ต้องอยู่ระหว่าง 0 ถึง 2,147,483,647', 'Seed must be between 0 and 2,147,483,647'),
    }
  }
  return { valid: true, value: num, error: '' }
})

function rollSeed() {
  seedMode.value = 'fixed'
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  seedInput.value = String((buf[0] % 999999) + 1)
}

function resetSeed() {
  seedMode.value = 'fixed'
  seedInput.value = '1'
}

const activeConstraints = computed(() => store.customConstraints.filter((c) => c && c.enabled !== false))
const currentConstraintsSig = computed(() => JSON.stringify(activeConstraints.value.map((c) => ({ type: c.type, params: c.params, label: c.label }))))
const currentSeedSig = computed(() => `${seedMode.value}:${seedMode.value === 'random' ? 'random' : parsedSeed.value.value}`)
const changedRules = computed(() =>
  submitted.value.join() !== chosen.value.join()
  || submittedConstraintsSig.value !== currentConstraintsSig.value
  || (seedMode.value === 'fixed' && submittedSeedSig.value !== currentSeedSig.value)
)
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
  if (!store.ready || busy.value || !parsedSeed.value.valid) return
  error.value = ''; scheduleId.value = ''; status.value = 'importing'; elapsed.value = 0
  jobId.value = ''
  solver.value = null
  queuePosition.value = null
  queuedAt.value = null
  startedAt.value = null
  importIssues.value = []
  submitted.value = [...chosen.value]
  submittedConstraintsSig.value = currentConstraintsSig.value
  submittedSeedSig.value = currentSeedSig.value
  const reqSeedMode = seedMode.value
  const reqSeed = parsedSeed.value.value
  const constraintsToSend = store.customConstraints.map((c) => ({
    ...(c.id && !String(c.id).startsWith('local_') ? { id: c.id } : {}),
    type: c.type,
    enabled: c.enabled !== false,
    label: c.label,
    params: c.params,
  }))
  submittedFiles.value = TYPE_KEYS.map((key) => ({ key, file: TYPES[key].file, count: store.tables[key].rows.length }))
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
        throw new Error(tr('เซิร์ฟเวอร์พบข้อผิดพลาดในข้อมูล กรุณากลับไปตรวจสอบข้อมูล', 'Server found validation errors. Please review your dataset.'))
      }
      if (!dataset.datasetId || !Number.isInteger(dataset.version)) {
        throw new Error(tr('API ไม่ได้ส่งรหัสและเวอร์ชันชุดข้อมูล', 'API did not return dataset ID and version'))
      }
      importedDataset = { body: importBody, datasetId: dataset.datasetId, datasetVersion: dataset.version }
    }
    const { datasetId, datasetVersion } = saved ? { datasetId: source.id, datasetVersion: source.version } : importedDataset
    const body = JSON.stringify({
      datasetId,
      datasetVersion,
      rules: submitted.value,
      customConstraints: constraintsToSend,
      seed: reqSeed,
      seedMode: reqSeedMode,
    })
    status.value = 'submitting'
    if (reqSeedMode === 'random' || lastRequest?.body !== body) lastRequest = { body, key: crypto.randomUUID() }
    const data = await readJson('/api/solve-jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': lastRequest.key },
      body,
      signal,
    })
    if (typeof data.jobId !== 'string' || !data.jobId) throw new Error(tr('API ไม่ได้ส่งรหัสงาน', 'API did not return a job ID'))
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
    stop(); status.value = 'failed'; error.value = `${tr('เริ่มจัดตารางไม่ได้', 'Could not start scheduling')} · ${e.message}`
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
    if (!['succeeded', 'failed', 'cancelled'].includes(d.status)) {
      throw new Error(tr('API ส่งสถานะงานไม่ถูกต้อง', 'API returned an invalid job status'))
    }
    solver.value = d
    if (d.status === 'succeeded') {
      if (!d.scheduleId) throw new Error(tr('API ไม่ได้ส่งรหัสตาราง', 'API did not return a schedule ID'))
      status.value = 'loadingResult'
      const result = await fetchSchedule(d.scheduleId, { signal })
      if (signal.aborted) return
      saveScheduleResult({ ...result, id: d.scheduleId, name: result.name || `${tr('ตาราง', 'Schedule')} ${d.scheduleId}`, source: 'generated' })
      scheduleId.value = d.scheduleId
    }
    lastRequest = null
    stop()
    status.value = d.status
    error.value = d.status === 'failed'
      ? d.error?.message ?? tr('จัดตารางไม่สำเร็จ ตรวจเงื่อนไขและลองใหม่', 'Scheduling failed. Review the selected rules and try again.')
      : ''
  } catch (e) {
    if (signal.aborted) return
    stop(); status.value = 'failed'; error.value = `${tr('อ่านผลการจัดตารางไม่ได้', 'Could not fetch schedule result')} · ${e.message}`
  }
}
async function cancel() {
  cancelling.value = true
  try {
    await readJson(`${jobPath()}/cancel`, { method: 'POST', signal: controller.signal })
  } catch (e) {
    if (!controller.signal.aborted && busy.value) error.value = `${tr('ยกเลิกไม่ได้', 'Could not cancel job')} · ${e.message}`
  } finally {
    cancelling.value = false
  }
}
const activity = computed(() => ({
  importing: tr('กำลังส่งข้อมูลจากไฟล์ CSV ทั้ง 7 ไฟล์ให้เซิร์ฟเวอร์ตรวจสอบ', 'Uploading all 7 CSV files to the server for verification'),
  submitting: tr('กำลังส่งชุดข้อมูลและเงื่อนไขที่เลือกเพื่อสร้างงานจัดตาราง', 'Submitting dataset and selected rules to create a solve job'),
  queued: tr('เซิร์ฟเวอร์รับงานแล้ว กำลังรอให้ตัวจัดตารางเริ่มคำนวณ', 'Job queued on server. Waiting for the solver to start'),
  running: submitted.value.length
    ? tr(
        `กำลังหาคาบ ครู และห้องให้แต่ละวิชาที่ลงทะเบียน ตามสิทธิ์การสอนและเงื่อนไข ${submitted.value.join(', ')}`,
        `Assigning timeslots, teachers, and rooms under mandatory rules and conditions ${submitted.value.join(', ')}`
      )
    : tr(
        'กำลังหาคาบ ครู และห้องให้แต่ละวิชาที่ลงทะเบียน ตามข้อบังคับพื้นฐาน H1–H8',
        'Assigning timeslots, teachers, and rooms under mandatory rules H1–H8'
      ),
  loadingResult: tr('คำนวณเสร็จแล้ว กำลังโหลดตารางเรียนจากเซิร์ฟเวอร์', 'Solved! Loading timetable from server'),
  succeeded: tr('ตารางเรียนพร้อมเปิดดูแล้ว', 'Timetable is ready to view'),
})[status.value])

const statusLabel = computed(() => ({
  idle: tr('ยังไม่เริ่ม', 'Not started'),
  importing: tr('กำลังบันทึกชุดข้อมูล', 'Uploading dataset'),
  submitting: tr('กำลังส่งงาน', 'Submitting job'),
  queued: tr('รอคิว', 'Queued'),
  running: tr('กำลังคำนวณ', 'Solving'),
  loadingResult: tr('กำลังโหลดผล', 'Loading result'),
  succeeded: tr('สำเร็จ', 'Succeeded'),
  failed: tr('ล้มเหลว', 'Failed'),
  cancelled: tr('ยกเลิกแล้ว', 'Cancelled'),
})[status.value])
</script>

<template>
  <div class="workspace">
  <WorkflowHeader
    :title="tr('จัดตารางอัตโนมัติ', 'Generate Timetable')"
    :description="tr('เลือกเงื่อนไขพิเศษที่ต้องการได้อิสระ (0–5 ข้อ) ระบบใช้ข้อบังคับพื้นฐาน H1–H8 ทุกครั้ง', 'Select any special conditions (0–5). Mandatory constraints H1–H8 are always enforced.')"
  />
  <div class="grid gap-4 xl:grid-cols-[1.3fr_1fr]">

  <div class="min-w-0">
  <section class="card">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-lg font-bold">{{ tr('เงื่อนไขพิเศษ', 'Special Conditions') }}</h2>
      <span class="status-chip bg-primary-50 text-primary-700">{{ tr('เลือกแล้ว', 'Selected') }} {{ chosen.length }}/5</span>
    </div>
    <div class="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full bg-primary-600 transition-all" :style="{width: (chosen.length / 5) * 100 + '%'}"></div></div>
    <label v-for="r in RULES" :key="r.id" class="mt-3 flex cursor-pointer items-center gap-3 rounded-xl border p-4 transition-colors" :class="rules[r.id] ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 hover:bg-slate-50'">
      <span class="icon-tile !size-10 !bg-white border border-slate-200 font-bold">{{ r.id }}</span>
      <span class="min-w-0 flex-1"><span class="font-bold">{{ r.title }}</span><span class="block text-sm text-slate-600">{{ r.desc }}</span></span>
      <input v-model="rules[r.id]" type="checkbox" class="size-5 shrink-0 accent-emerald-700" :disabled="busy" />
    </label>
  </section>
  <CustomConstraintsEditor :disabled="busy" />
  </div>

  <section class="card self-start">
    <div class="flex items-center gap-3">
      <span class="icon-tile"><Cpu class="size-6" /></span>
      <div>
        <h2 class="text-lg font-bold">{{ tr('การประมวลผล', 'Solver Status') }}</h2>
        <p class="text-sm text-slate-500">{{ tr('ติดตามสถานะจากตัวจัดตาราง', 'Track live solver progress') }}</p>
      </div>
    </div>
    <div class="mt-4 flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <CheckCircle2 v-if="status === 'succeeded'" class="size-7 text-primary-700" /><AlertTriangle v-else-if="status === 'failed'" class="size-7 text-red-600" /><Clock v-else class="size-7 text-slate-500" :class="{ 'motion-safe:animate-pulse': busy }" />
      <div>
        <div role="status" aria-atomic="true">
          <p class="font-bold">{{ statusLabel }}</p>
          <p v-if="activity" class="mt-1 text-sm text-slate-700">{{ activity }}</p>
        </div>
        <p v-if="status !== 'idle'" class="text-sm text-slate-500">{{ tr('เวลารวม', 'Elapsed') }} {{ elapsed }} {{ tr('วินาที', 's') }}</p>
      </div>
    </div>
    <details v-if="submittedFiles.length" class="mt-3 rounded-lg border border-slate-200 px-3 py-2 text-sm">
      <summary class="cursor-pointer font-semibold">{{ tr('ข้อมูลที่ใช้ในงานนี้', 'Dataset used for this run') }} · {{ submittedFiles.length }} {{ tr('ไฟล์', 'files') }}</summary>
      <ul class="mt-2 divide-y divide-slate-100">
        <li v-for="item in submittedFiles" :key="item.file" class="flex flex-wrap justify-between gap-2 py-1">
          <span>{{ typeLabel(item.key) }} · {{ item.file }}</span><span>{{ item.count }} {{ tr('แถว', 'rows') }}</span>
        </li>
      </ul>
    </details>
    <div class="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <label for="solver-seed-input" class="text-sm font-bold">{{ tr('ค่า Seed ของ AI', 'AI Solver Seed') }}</label>
        <div class="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold" role="group" :aria-label="tr('โหมดค่า Seed', 'Seed mode')">
          <button
            type="button"
            class="rounded-md px-2.5 py-1 transition-colors"
            :class="seedMode === 'fixed' ? 'bg-primary-700 text-white' : 'text-slate-600 hover:bg-slate-100'"
            :aria-pressed="seedMode === 'fixed'"
            :disabled="busy"
            @click="seedMode = 'fixed'"
          >
            {{ tr('กำหนดเอง', 'Fixed') }}
          </button>
          <button
            type="button"
            class="rounded-md px-2.5 py-1 transition-colors"
            :class="seedMode === 'random' ? 'bg-primary-700 text-white' : 'text-slate-600 hover:bg-slate-100'"
            :aria-pressed="seedMode === 'random'"
            :disabled="busy"
            @click="seedMode = 'random'"
          >
            {{ tr('สุ่มทุกครั้ง', 'Random') }}
          </button>
        </div>
      </div>

      <div v-if="seedMode === 'fixed'" class="mt-2.5 flex flex-wrap items-center gap-2">
        <input
          id="solver-seed-input"
          v-model="seedInput"
          type="text"
          inputmode="numeric"
          placeholder="1"
          class="min-w-28 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm"
          :class="{ '!border-red-500': !parsedSeed.valid }"
          :disabled="busy"
        />
        <button type="button" class="btn-ghost !min-h-9 !px-3 !py-1.5 text-xs" :disabled="busy" @click="rollSeed">
          <Dices class="size-3.5" /> {{ tr('สุ่มเลข', 'Roll') }}
        </button>
        <button
          v-if="String(seedInput).trim() !== '1'"
          type="button"
          class="btn-ghost !min-h-9 !px-2.5 !py-1.5 text-xs"
          :disabled="busy"
          :title="tr('รีเซ็ตเป็นค่าเริ่มต้น (1)', 'Reset to default (1)')"
          @click="resetSeed"
        >
          <RotateCcw class="size-3.5" /> 1
        </button>
      </div>
      <p v-else class="mt-2 text-xs text-slate-600">
        {{ tr('ระบบจะสุ่มค่า Seed ใหม่ให้ทุกครั้งที่กดเริ่มจัดตาราง เพื่อสร้างรูปแบบตารางทางเลือกที่ผ่านทุกเงื่อนไข', 'A new random seed will be rolled on each run to generate alternative valid timetables.') }}
      </p>

      <p v-if="!parsedSeed.valid" role="alert" class="mt-1.5 text-xs font-medium text-red-700">{{ parsedSeed.error }}</p>
      <p v-else-if="seedMode === 'fixed'" class="mt-1.5 text-xs text-slate-500">
        {{ tr('ใช้ Seed เดิมจะได้ตารางเหมือนเดิมทุกครั้ง · เปลี่ยนเลข (0–2,147,483,647) เพื่อลองรูปแบบตารางอื่น', 'Same seed reproduces the exact same timetable · change (0–2,147,483,647) for alternative layouts.') }}
      </p>
    </div>

    <div class="mt-4 flex flex-wrap items-center gap-3">
      <button class="btn" :disabled="!store.ready || !parsedSeed.valid || busy || cancelling" @click="start">{{ status === 'failed' ? tr('ลองใหม่', 'Retry') : tr('เริ่มจัดตาราง', 'Start Scheduling') }}</button>
      <button v-if="jobId && ['queued', 'running'].includes(status)" class="btn-ghost" :disabled="cancelling" @click="cancel">{{ tr('ยกเลิก', 'Cancel') }}</button>
    </div>
    <p v-if="!store.ready" class="mt-2 text-sm text-amber-700">{{ tr('ต้องนำเข้าครบ 7 ไฟล์และไม่มีข้อผิดพลาดก่อน', 'Upload all 7 files with zero errors first.') }} <RouterLink to="/validate" class="underline">{{ tr('ตรวจสอบข้อมูล', 'Validate Data') }}</RouterLink></p>
    <p v-if="status === 'queued' && queuePosition > 0" class="mt-2 text-sm text-slate-700">{{ tr(`ลำดับคิว ${queuePosition} · รอมา ${queueSeconds} วินาที`, `Queue position ${queuePosition} · waiting ${queueSeconds}s`) }}</p>
    <p v-else-if="status === 'queued' && queueSeconds != null" class="mt-2 text-sm text-slate-700">{{ tr(`รอเริ่มคำนวณ ${queueSeconds} วินาที`, `Waiting to start (${queueSeconds}s)`) }}</p>
    <p v-if="status === 'running' && runningSeconds != null" class="mt-2 text-sm text-slate-700">{{ tr(`รอคิว ${queueSeconds} วินาที · กำลังคำนวณ ${runningSeconds} วินาที`, `Queued ${queueSeconds}s · solving ${runningSeconds}s`) }}</p>
    <ActionModal v-if="error" error @close="error = ''">{{ error }}</ActionModal>
    <p v-if="solver?.solverStatus" class="mt-2">{{ tr('ผลจากตัวจัดตาราง', 'Solver status:') }} <strong>{{ solver.solverStatus }}</strong></p>
    <p v-if="Number.isFinite(solver?.elapsedMs)" class="mt-1 text-sm text-slate-600">{{ tr('เวลาคำนวณจากเซิร์ฟเวอร์', 'Server solve time:') }} {{ (solver.elapsedMs / 1000).toFixed(2) }} {{ tr('วินาที', 's') }}</p>
    <ul v-if="solver?.diagnosis?.length || importIssues.length" class="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
      <li v-for="(item, index) in [...importIssues, ...(solver?.diagnosis ?? [])]" :key="index">{{ item.message ?? item }}<span v-if="item.fix"> · {{ item.fix }}</span></li>
    </ul>
    <RouterLink v-if="importIssues.length" to="/validate" class="mt-2 inline-block text-primary-700 underline">{{ tr('กลับไปตรวจสอบข้อมูล', 'Return to Validation') }}</RouterLink>
    <p v-if="status !== 'idle'" class="mt-1 text-sm text-slate-600">
      {{ tr('เงื่อนไขที่ส่ง', 'Rules:') }} {{ submitted.length ? submitted.join(', ') : tr('ไม่มี (เฉพาะ H1–H8)', 'None (H1–H8 only)') }}
      <span v-if="solver?.customConstraints?.filter(c => c.enabled !== false).length"> · {{ tr(`เงื่อนไขเพิ่มเติม ${solver.customConstraints.filter(c => c.enabled !== false).length} ข้อ`, `${solver.customConstraints.filter(c => c.enabled !== false).length} custom`) }}</span>
      · Seed <strong class="font-mono">{{ solver?.seed ?? (seedMode === 'random' ? tr('สุ่ม', 'random') : parsedSeed.value) }}</strong><span v-if="solver?.seedMode === 'random'"> ({{ tr('สุ่ม', 'random') }})</span>
    </p>
    <p v-if="scheduleId && changedRules" class="mt-2 text-sm text-amber-700">{{ tr('ตารางนี้ใช้เงื่อนไขชุดก่อนหน้า กดเริ่มจัดตารางเพื่อใช้ชุดที่เลือกใหม่', 'The displayed schedule used earlier rules. Run again to apply your updated selection.') }}</p>
    <RouterLink v-if="status === 'succeeded'" :to="{ path: '/timetable', query: { scheduleId } }" class="btn mt-3">{{ tr('ดูตารางเรียน', 'Open Timetable') }}</RouterLink>
  </section>
  </div>
  </div>
</template>
