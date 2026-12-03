<script setup>
import { computed, ref } from 'vue'
import { useDataset } from '../stores/dataset'
import { downloadCsv, readCsvFile } from '../lib/csv'
import { COLS, checkSchedule } from '../lib/checkSchedule'

const store = useDataset()
const rows = ref([])
const header = ref([])
const name = ref('')
const on = ref({ A: false, B: false, C: false, D: false, E: false })

const headerOk = computed(() => header.value.length === COLS.length && COLS.every((c, i) => header.value[i] === c))
const tables = computed(() => Object.fromEntries(Object.entries(store.tables).map(([k, t]) => [k, t.rows])))
const results = computed(() => (rows.value.length && store.allFilesReady ? checkSchedule(rows.value, tables.value, on.value) : []))
const failed = computed(() => results.value.filter((r) => r.state === 'fail'))
const canDownload = computed(() => results.value.length && !failed.value.length && headerOk.value)

async function pick(e) {
  const f = e.target.files[0]
  e.target.value = ''
  if (!f) return
  const p = await readCsvFile(f)
  header.value = p.columns; rows.value = p.rows; name.value = f.name
}
</script>

<template>
  <h1 class="text-2xl font-bold">ส่งออกผลลัพธ์</h1>
  <p class="text-slate-600">ตรวจ output.csv กับข้อมูลต้นทางก่อนส่ง แล้วดาวน์โหลดไฟล์ที่ผ่านการตรวจ</p>

  <section class="card mt-4">
    <h2 class="text-lg font-semibold">เงื่อนไขพิเศษที่จับสลาก</h2>
    <div class="mt-1 flex flex-wrap gap-4">
      <label v-for="id in ['A', 'B', 'C', 'D', 'E']" :key="id" class="flex items-center gap-2"><input v-model="on[id]" type="checkbox" class="h-4 w-4 accent-emerald-700" />{{ id }}</label>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-3">
      <label class="btn-ghost cursor-pointer">เลือกไฟล์ output.csv<input type="file" accept=".csv" class="sr-only" @change="pick" /></label>
      <span v-if="name" class="text-sm text-slate-600">{{ name }} · {{ rows.length }} แถว (ควรเป็น {{ store.summary.periods }})</span>
    </div>
    <p v-if="!store.allFilesReady" class="mt-2 text-amber-700">ต้องนำเข้าข้อมูลต้นทางครบ 7 ไฟล์ก่อน จึงจะตรวจได้</p>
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
    <span v-if="results.length && !canDownload" class="text-sm text-red-700">แก้รายการที่ไม่ผ่านก่อนส่ง</span>
  </div>
</template>