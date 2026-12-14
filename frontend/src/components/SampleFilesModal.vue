<script setup>
import { computed, ref, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { Download, FileSpreadsheet, FileText, FolderInput, Loader2, RefreshCw, Table2, X } from 'lucide-vue-next'
import { useDataset } from '../stores/dataset'
import { lang, tr, typeLabel } from '../lib/preferences'
import { TYPE_KEYS } from '../lib/schema'

const emit = defineEmits(['imported'])
const router = useRouter()
const store = useDataset()

const dialog = ref(null)
const confirmation = useTemplateRef('confirmation')
const loading = ref(false)
const error = ref('')
const pack = ref(null)
const activeType = ref('teacher')
const notice = ref('')

// แคชชุดตัวอย่างในหน่วยความจำเพื่อให้เปิดดูรอบถัดไปได้ทันที
let cachedPack = null

const files = computed(() => {
  if (!pack.value?.files?.length) return []
  const order = new Map(TYPE_KEYS.map((key, idx) => [key, idx]))
  return [...pack.value.files].sort((a, b) => (order.get(a.type) ?? 99) - (order.get(b.type) ?? 99))
})

const activeFile = computed(() => files.value.find((f) => f.type === activeType.value) ?? files.value[0] ?? null)

async function fetchSamples(force = false) {
  if (!force && cachedPack) {
    pack.value = cachedPack
    return
  }
  loading.value = true
  error.value = ''
  try {
    const res = await fetch('/api/datasets/samples', { credentials: 'same-origin' })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.files?.length) {
      throw new Error(data?.error?.message || `HTTP ${res.status}`)
    }
    cachedPack = data
    pack.value = data
  } catch (cause) {
    error.value = `${tr('โหลดไฟล์ตัวอย่างไม่สำเร็จ', 'Failed to load sample files')} · ${cause.message}`
  } finally {
    loading.value = false
  }
}

async function open(type = 'teacher') {
  activeType.value = TYPE_KEYS.includes(type) ? type : 'teacher'
  notice.value = ''
  if (dialog.value && !dialog.value.open) dialog.value.showModal()
  await fetchSamples(false)
}

function close() {
  if (dialog.value?.open) dialog.value.close()
}

async function importSamplePack() {
  if (!files.value.length) return
  if (store.summary.filesReady > 0) {
    const ok = await confirmation.value?.ask(
      tr('นำเข้าชุดข้อมูลตัวอย่างทั้ง 7 ไฟล์แทนข้อมูลปัจจุบันหรือไม่?', 'Load all 7 sample files and replace your current dataset?'),
      tr('นำเข้าชุดตัวอย่าง', 'Load Samples')
    )
    if (!ok) return
  }
  const nextTables = {}
  for (const file of files.value) {
    const rows = Array.isArray(file.rows) && file.rows.length ? file.rows : (file.sampleRows ?? [])
    nextTables[file.type] = {
      columns: [...(file.columns ?? [])],
      rows: rows.map((r) => ({ ...r })),
      sourceName: file.fileName,
    }
  }
  store.replaceDraft(nextTables, [])
  emit('imported')
  close()
  router.push('/upload')
}

defineExpose({ open, close })
</script>

<template>
  <ActionModal ref="confirmation" />
  <dialog
    ref="dialog"
    aria-labelledby="sample-files-title"
    class="m-auto open:flex open:flex-col h-[min(46rem,92dvh)] w-[min(60rem,calc(100%-1.5rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-900/50"
  >
    <header class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <FileSpreadsheet class="size-5 shrink-0 text-primary-700" aria-hidden="true" />
          <h2 id="sample-files-title" class="text-lg font-bold">{{ tr('ตัวอย่างไฟล์ที่ต้องเตรียม (ครบ 7 ไฟล์)', 'Required Input File Samples (All 7 Files)') }}</h2>
        </div>
        <p class="mt-1 text-sm text-slate-600">
          {{ pack
            ? (lang === 'en' ? pack.descriptionEn : pack.descriptionTh)
            : tr('ดูโครงสร้างคอลัมน์ ตัวอย่างข้อมูล และดาวน์โหลดไฟล์ CSV ตัวอย่างที่พร้อมจัดตารางจริงครบเงื่อนไข A–E', 'Inspect columns, preview sample rows, and download ready-to-solve CSV samples supporting rules A–E.') }}
        </p>
      </div>
      <button type="button" class="btn-ghost !min-h-9 !px-2.5 !py-1.5" :aria-label="tr('ปิดหน้าต่าง', 'Close dialog')" @click="close">
        <X class="size-4" />
      </button>
    </header>

    <div class="flex min-h-0 flex-1 flex-col overflow-hidden p-5">
      <div v-if="loading" class="flex flex-1 flex-col items-center justify-center gap-3 py-12 text-slate-600" role="status">
        <Loader2 class="size-7 animate-spin text-primary-700" />
        <p class="text-sm font-medium">{{ tr('กำลังโหลดตัวอย่างไฟล์ทั้ง 7 ไฟล์…', 'Loading 7 sample files…') }}</p>
      </div>

      <div v-else-if="error" class="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-red-200 bg-red-50 p-6 text-center">
        <p class="text-sm font-medium text-red-700">{{ error }}</p>
        <button type="button" class="btn-ghost" @click="fetchSamples(true)">
          <RefreshCw class="size-4" /> {{ tr('ลองโหลดใหม่', 'Retry') }}
        </button>
      </div>

      <template v-else-if="activeFile">
        <!-- แท็บเลือกไฟล์ทั้ง 7 ประเภท -->
        <div class="flex flex-wrap gap-1.5 pb-3" role="tablist" :aria-label="tr('เลือกไฟล์ตัวอย่าง', 'Select sample file')">
          <button
            v-for="file in files"
            :key="file.type"
            type="button"
            role="tab"
            :aria-selected="activeFile.type === file.type"
            class="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors"
            :class="activeFile.type === file.type
              ? 'border-primary-700 bg-primary-700 text-white'
              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-primary-600 hover:bg-primary-50'"
            @click="activeType = file.type"
          >
            <FileText class="size-3.5 shrink-0" aria-hidden="true" />
            <span class="font-mono">{{ file.fileName }}</span>
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          <!-- หัวรายละเอียดไฟล์ที่เลือก -->
          <div class="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-base font-bold text-primary-900">
                  {{ lang === 'en' ? activeFile.titleEn : activeFile.titleTh }}
                </h3>
                <span class="rounded-md border border-emerald-300 bg-white px-2 py-0.5 font-mono text-xs font-semibold text-primary-700">{{ activeFile.fileName }}</span>
                <span class="text-xs font-medium text-slate-600">
                  {{ activeFile.rowCount ?? activeFile.rows?.length ?? activeFile.sampleRows?.length ?? 0 }} {{ tr('แถวตัวอย่าง', 'sample rows') }}
                </span>
              </div>
              <p class="mt-1 text-sm text-slate-700">{{ lang === 'en' ? activeFile.descriptionEn : activeFile.descriptionTh }}</p>
            </div>
            <a
              :href="activeFile.downloadUrl || `/api/datasets/samples?type=${encodeURIComponent(activeFile.type)}&format=csv`"
              :download="activeFile.fileName"
              class="btn !min-h-10 shrink-0 text-sm"
            >
              <Download class="size-4" /> {{ tr(`ดาวน์โหลด ${activeFile.fileName}`, `Download ${activeFile.fileName}`) }}
            </a>
          </div>

          <!-- คำอธิบายคอลัมน์ -->
          <section v-if="activeFile.columnGuides?.length">
            <h4 class="mb-2 text-sm font-bold text-slate-800">{{ tr('โครงสร้างคอลัมน์ที่ต้องมี', 'Required Column Schema') }}</h4>
            <div class="overflow-x-auto rounded-xl border border-slate-200">
              <table class="w-full border-collapse text-left text-xs sm:text-sm">
                <thead class="bg-slate-50 text-slate-700">
                  <tr>
                    <th class="border-b border-slate-200 px-3 py-2 font-semibold">{{ tr('ชื่อคอลัมน์', 'Column') }}</th>
                    <th class="border-b border-slate-200 px-3 py-2 font-semibold">{{ tr('รูปแบบ', 'Format') }}</th>
                    <th class="border-b border-slate-200 px-3 py-2 font-semibold">{{ tr('ตัวอย่างค่า', 'Example') }}</th>
                    <th class="border-b border-slate-200 px-3 py-2 font-semibold">{{ tr('คำอธิบาย', 'Description') }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr v-for="col in activeFile.columnGuides" :key="col.name">
                    <td class="px-3 py-2 font-mono font-semibold text-primary-700">
                      {{ col.name }}
                      <span v-if="col.required" class="ml-1 text-red-600" :title="tr('จำเป็น', 'Required')">*</span>
                    </td>
                    <td class="px-3 py-2 font-mono text-xs text-slate-500">{{ col.type }}</td>
                    <td class="px-3 py-2 font-mono text-xs">{{ col.example }}</td>
                    <td class="px-3 py-2 text-slate-700">{{ lang === 'en' ? col.descriptionEn : col.descriptionTh }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <!-- ตารางตัวอย่างข้อมูล -->
          <section v-if="activeFile.sampleRows?.length">
            <div class="mb-2 flex items-center justify-between gap-2">
              <h4 class="inline-flex items-center gap-1.5 text-sm font-bold text-slate-800">
                <Table2 class="size-4 text-primary-700" aria-hidden="true" />
                {{ tr('ตัวอย่างข้อมูลในไฟล์', 'Sample Rows Preview') }}
              </h4>
              <span class="text-xs text-slate-500">
                {{ tr(`แสดง ${activeFile.sampleRows.length} จาก ${activeFile.rowCount ?? activeFile.sampleRows.length} แถว`, `Showing ${activeFile.sampleRows.length} of ${activeFile.rowCount ?? activeFile.sampleRows.length} rows`) }}
              </span>
            </div>
            <div class="overflow-x-auto rounded-xl border border-slate-200">
              <table class="w-full border-collapse text-left text-xs">
                <thead class="bg-slate-50 font-mono text-slate-700">
                  <tr>
                    <th v-for="col in activeFile.columns" :key="col" class="whitespace-nowrap border-b border-slate-200 px-3 py-2 font-semibold">{{ col }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr v-for="(row, idx) in activeFile.sampleRows" :key="idx" class="hover:bg-slate-50">
                    <td v-for="col in activeFile.columns" :key="col" class="whitespace-nowrap px-3 py-1.5">{{ row[col] }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </template>
    </div>

    <footer class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
      <p class="text-xs text-slate-600">
        {{ tr('ชุดตัวอย่างทั้ง 7 ไฟล์ผ่านข้อบังคับ H1–H8 และเงื่อนไขพิเศษ A–E ครบทุกข้อ', 'All 7 sample files pass H1–H8 and all special rules A–E.') }}
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="files.length"
          type="button"
          class="btn !min-h-10 text-sm"
          @click="importSamplePack"
        >
          <FolderInput class="size-4" /> {{ tr('ใช้ชุดตัวอย่างทั้ง 7 ไฟล์ทันที', 'Load All 7 Samples Now') }}
        </button>
        <button type="button" class="btn-ghost !min-h-10 text-sm" @click="close">{{ tr('ปิด', 'Close') }}</button>
      </div>
    </footer>
  </dialog>
</template>
