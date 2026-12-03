<script setup>
import { computed, ref, watch } from 'vue'
import { useDataset } from '../stores/dataset'
import { downloadCsv, readCsvFile } from '../lib/csv'
import { COLS, checkSchedule } from '../lib/checkSchedule'
import { inputTables, saveScheduleResult, scheduleResult, scheduleStorageError } from '../lib/scheduleResult'
import { downloadWorkbook } from '../lib/exportWorkbook'

const store = useDataset()
const rows = ref([])
const header = ref([])
const name = ref('')
const on = ref({ A: false, B: false, C: false, D: false, E: false })
const snapshot = ref(null)
const serverReport = ref(null)
const serverTables = ref(null)
const lockedRules = ref(false)
const error = ref('')
const exporting = ref(false)
const choiceCount = computed(() => Object.values(on.value).filter(Boolean).length)
watch(scheduleResult, (result) => {
  if (!result) return
  rows.value = result.rows
  name.value = result.name
  header.value = COLS
  snapshot.value = result.tables ?? null
  serverReport.value = result.validation ?? null
  serverTables.value = result.displayTables ?? null
  lockedRules.value = Boolean(result.id)
  on.value = Object.fromEntries(Object.keys(on.value).map((id) => [id, result.rules?.[id] === true]))
}, { immediate: true })

const headerOk = computed(() => header.value.length === COLS.length && COLS.every((c, i) => header.value[i] === c))
const tables = computed(() => serverReport.value && serverTables.value ? serverTables.value : snapshot.value ?? inputTables(store))
const ready = computed(() => lockedRules.value ? Boolean(serverReport.value) : Boolean(snapshot.value) || store.ready)
const results = computed(() => {
  if (!rows.value.length || !ready.value || !headerOk.value) return []
  if (serverReport.value) return (serverReport.value.rules ?? []).map((rule) => ({
    id: rule.code, title: rule.nameTh, state: rule.enabled ? (rule.passed ? 'pass' : 'fail') : 'off',
    count: rule.violations, examples: rule.examples ?? [],
  }))
  return checkSchedule(rows.value, tables.value, on.value)
})
const failed = computed(() => results.value.filter((r) => r.state === 'fail'))
const canDownload = computed(() => results.value.length > 0 && !failed.value.length && choiceCount.value === 2 && serverReport.value?.valid !== false)
const canExportExcel = computed(() => canDownload.value && ['timeslot', 'subject', 'student_group'].every((key) => tables.value[key]?.length))

async function exportExcel() {
  if (!canExportExcel.value || exporting.value) return
  exporting.value = true
  error.value = ''
  try { await downloadWorkbook(rows.value, JSON.parse(JSON.stringify(tables.value))) }
  catch (e) { error.value = `สร้างไฟล์ Excel ไม่สำเร็จ · ${e.message}` }
  finally { exporting.value = false }
}

async function pick(e) {
  const f = e.target.files[0]
  e.target.value = ''
  if (!f) return
  error.value = ''
  try {
    const p = await readCsvFile(f)
    if (p.parseErrors.length) throw new Error(p.parseErrors.join(' · '))
    if (p.rows.length && p.columns.length === COLS.length && COLS.every((key, i) => p.columns[i] === key)) {
      saveScheduleResult({
        rows: p.rows, name: f.name, rules: { ...on.value },
        tables: store.ready ? JSON.parse(JSON.stringify(inputTables(store))) : null,
      })
    } else {
      snapshot.value = null
      serverReport.value = null
      serverTables.value = null
      lockedRules.value = false
      header.value = p.columns; rows.value = p.rows; name.value = f.name
    }
  } catch (e) { error.value = `อ่าน CSV ไม่สำเร็จ · ${e.message}` }
}

function chooseRule(id, enabled) {
  on.value[id] = enabled
  const result = scheduleResult.value
  if (result && headerOk.value && rows.value === result.rows) {
    saveScheduleResult({ ...result, rules: { ...on.value } })
  }
}
</script>

<template>
  <h1 class="text-2xl font-bold">ส่งออกผลลัพธ์</h1>
  <p class="text-slate-600">ตรวจ output.csv กับข้อมูลต้นทางก่อนส่ง แล้วดาวน์โหลดไฟล์ที่ผ่านการตรวจ</p>

  <section class="card mt-4">
    <h2 class="text-lg font-semibold">เงื่อนไขพิเศษที่จับสลาก</h2>
    <div class="mt-1 flex flex-wrap gap-4">
      <label v-for="id in ['A', 'B', 'C', 'D', 'E']" :key="id" class="flex items-center gap-2"><input :checked="on[id]" type="checkbox" :disabled="lockedRules" class="h-4 w-4 accent-emerald-700" @change="chooseRule(id, $event.target.checked)" />{{ id }}</label>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-3">
      <label class="btn-ghost cursor-pointer">เลือกไฟล์ output.csv<input type="file" accept=".csv" class="sr-only" @change="pick" /></label>
      <span v-if="name" class="text-sm text-slate-600">{{ name }} · {{ rows.length }} แถว</span>
    </div>
    <p v-if="!ready" class="mt-2 text-amber-700">{{ lockedRules ? 'เซิร์ฟเวอร์ยังไม่ได้ส่งผลการตรวจตาราง' : 'ต้องนำเข้าข้อมูลต้นทางครบ 7 ไฟล์และแก้ข้อผิดพลาดก่อน' }}</p>
    <p v-if="choiceCount !== 2" class="mt-2 text-amber-700">{{ lockedRules ? 'ตารางนี้จัดด้วยเงื่อนไขพิเศษไม่ครบ 2 ข้อตามโจทย์' : 'เลือกเงื่อนไขตามที่กรรมการจับสลาก 2 ข้อก่อนส่งออก' }}</p>
    <p v-if="name && !headerOk" class="mt-2 rounded-lg bg-red-50 px-3 py-2 text-red-700" role="alert">หัวตารางต้องเป็น {{ COLS.join(',') }} ตามลำดับเท่านั้น (ตอนนี้: {{ header.join(',') }})</p>
  </section>

  <section v-if="results.length" class="card mt-4" aria-live="polite">
    <h2 class="text-lg font-semibold">ผลการตรวจ</h2>
    <ul class="mt-2 space-y-2">
      <li v-for="r in results" :key="r.id" class="rounded-lg border px-3 py-2" :class="r.state === 'fail' ? 'border-red-300 bg-red-50' : r.state === 'pass' ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-slate-50 text-slate-500'">
        <p class="font-semibold">{{ r.id }} · {{ r.title }}
          <span class="ml-2 text-sm font-normal">{{ r.state === 'fail' ? `ไม่ผ่าน ${r.count} รายการ` : r.state === 'pass' ? 'ผ่าน' : 'ไม่ได้เลือก' }}</span>
        </p>
        <ul v-if="r.examples.length" class="mt-1 list-disc pl-5 text-sm text-red-700">
          <li v-for="(e, i) in r.examples" :key="i">{{ e }}</li>
        </ul>
      </li>
    </ul>
  </section>

  <div class="mt-4 flex flex-wrap items-center gap-3">
    <button class="btn" :disabled="!canDownload" @click="downloadCsv('output.csv', COLS, rows)">ดาวน์โหลด output.csv</button>
    <button class="btn-ghost" :disabled="!canExportExcel || exporting" @click="exportExcel">{{ exporting ? 'กำลังสร้าง Excel…' : 'ดาวน์โหลด Excel' }}</button>
    <span v-if="failed.length" class="text-sm text-red-700">แก้รายการที่ไม่ผ่านก่อนส่ง</span>
  </div>
  <p v-if="error" class="mt-2 rounded-lg bg-red-50 px-3 py-2 text-red-700" role="alert">{{ error }}</p>
  <p v-if="scheduleStorageError" class="mt-2 text-sm text-amber-700" role="status">เบราว์เซอร์เก็บผลตารางไม่ได้ กรุณาส่งออกไฟล์ก่อนรีเฟรช</p>
</template>
