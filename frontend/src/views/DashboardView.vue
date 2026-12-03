<script setup>
import { computed } from 'vue'
import { CheckCircle2, Circle } from 'lucide-vue-next'
import { useDataset } from '../stores/dataset'
import { TYPES, TYPE_KEYS } from '../lib/schema'

const store = useDataset()
const next = computed(() => {
  if (!store.allFilesReady) return { to: '/upload', label: 'นำเข้าข้อมูล', hint: `นำเข้าแล้ว ${store.summary.filesReady} จาก 7 ไฟล์` }
  if (store.errors.length) return { to: '/validate', label: 'แก้ไขข้อผิดพลาด', hint: `พบข้อผิดพลาด ${store.errors.length} รายการที่ต้องแก้ก่อนจัดตาราง` }
  return { to: '/generate', label: 'จัดตาราง', hint: 'ข้อมูลพร้อมแล้ว' }
})
</script>

<template>
  <h1 class="text-2xl font-bold">ระบบจัดตารางเรียนอัตโนมัติ</h1>
  <p class="text-slate-600">AI60-03 · นำเข้าข้อมูล ตรวจสอบ จัดตาราง และส่งออก output.csv</p>

  <section class="card mt-4 flex flex-wrap items-center justify-between gap-4">
    <div>
      <h2 class="text-lg font-semibold">ขั้นตอนถัดไป</h2>
      <p class="text-slate-600">{{ next.hint }}</p>
    </div>
    <RouterLink :to="next.to" class="btn">{{ next.label }}</RouterLink>
  </section>

  <section class="card mt-4">
    <h2 class="text-lg font-semibold">สถานะไฟล์ข้อมูล ({{ store.summary.filesReady }}/7)</h2>
    <ul class="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <li v-for="k in TYPE_KEYS" :key="k" class="flex items-center gap-2">
        <CheckCircle2 v-if="store.tables[k]" class="h-5 w-5 text-primary-700" />
        <Circle v-else class="h-5 w-5 text-slate-300" />
        <span>{{ TYPES[k].label }}</span>
        <span class="text-sm text-slate-500">{{ store.summary.counts[k] }} แถว</span>
      </li>
    </ul>
    <p v-if="store.allFilesReady" class="mt-3 text-slate-600">{{ store.summary.registrations }} รายการลงทะเบียน · {{ store.summary.periods }} คาบต่อสัปดาห์</p>
  </section>
</template>
