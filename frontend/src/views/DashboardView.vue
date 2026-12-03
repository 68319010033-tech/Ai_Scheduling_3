<script setup>
import WorkspaceBackup from '../components/WorkspaceBackup.vue'
import { computed } from 'vue'
import { CheckCircle2, Circle, ArrowRight, CalendarDays, FileText, ShieldCheck, Cpu, Download, UploadCloud } from 'lucide-vue-next'
import { useDataset } from '../stores/dataset'
import { TYPES, TYPE_KEYS } from '../lib/schema'
import { scheduleResult } from '../lib/scheduleResult'

const store = useDataset()
const next = computed(() => {
  if (!store.allFilesReady) return { to: '/upload', label: 'นำเข้าข้อมูล', hint: `นำเข้าแล้ว ${store.summary.filesReady} จาก 7 ไฟล์` }
  if (store.errors.length) return { to: '/validate', label: 'แก้ไขข้อผิดพลาด', hint: `พบข้อผิดพลาด ${store.errors.length} รายการที่ต้องแก้ก่อนจัดตาราง` }
  return { to: '/generate', label: 'จัดตาราง', hint: 'ข้อมูลพร้อมแล้ว' }
})
const steps = [
  { to: '/upload', label: 'นำเข้าข้อมูล', icon: UploadCloud, detail: 'เตรียมไฟล์ CSV ทั้ง 7 ประเภท' },
  { to: '/validate', label: 'ตรวจสอบข้อมูล', icon: ShieldCheck, detail: 'แก้ไขข้อมูลก่อนคำนวณ' },
  { to: '/generate', label: 'จัดตาราง', icon: Cpu, detail: 'กำหนดเงื่อนไขและเริ่มประมวลผล' },
  { to: '/timetable', label: 'ดูตารางเรียน', icon: CalendarDays, detail: 'ดูผลตามกลุ่ม ครู หรือห้อง' },
  { to: '/export', label: 'ส่งออก', icon: Download, detail: 'ตรวจผลและดาวน์โหลดไฟล์' },
]
const currentStep = computed(() => steps.findIndex(s => s.to === next.value.to))
const stepStatus = (index) => {
  if (index === 0 && store.allFilesReady) return 'done'
  if (index === 1 && store.ready) return 'done'
  if (index === currentStep.value) return 'current'
  if (index >= 3 && scheduleResult.value?.rows.length) return 'available'
  return 'pending'
}
</script>

<template>
  <div class="workspace">
    <p class="section-label">พื้นที่ทำงาน / AI60-03</p>
    <h1 class="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">ภาพรวมการจัดตารางเรียน</h1>
    <p class="mt-2 text-slate-600">จัดการข้อมูลและติดตามความคืบหน้าของตารางเรียนในที่เดียว</p>
    <section class="relative mt-6 overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-700 p-6 text-white sm:p-9">
      <CalendarDays aria-hidden="true" class="pointer-events-none absolute -right-8 -top-12 size-64 rotate-12 text-white/10" />
      <div class="relative max-w-2xl">
        <span class="status-chip bg-white/15 text-emerald-50">ขั้นตอนถัดไป</span>
        <h2 class="mt-4 text-2xl font-bold !text-white sm:text-3xl">{{ next.label }}</h2>
        <p class="mt-2 text-emerald-100">{{ next.hint }}</p>
        <div class="mt-6 flex flex-wrap gap-3">
          <RouterLink :to="next.to" class="btn-ghost !border-white !text-primary-900">{{ next.label }} <ArrowRight class="size-4" /></RouterLink>
          <RouterLink v-if="scheduleResult?.rows.length" to="/timetable" class="btn-ghost !border-white/30 !bg-white/10 !text-white">เปิดตารางล่าสุด</RouterLink>
        </div>
      </div>
    </section>
    <div class="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div class="metric"><span class="text-sm text-slate-500">ไฟล์ข้อมูล</span><p class="metric-value text-primary-900">{{ store.summary.filesReady }}<span class="text-lg text-slate-400"> / 7</span></p></div>
      <div class="metric"><span class="text-sm text-slate-500">รายการลงทะเบียน</span><p class="metric-value">{{ store.summary.registrations }}</p></div>
      <div class="metric"><span class="text-sm text-slate-500">คาบต่อสัปดาห์</span><p class="metric-value">{{ store.summary.periods }}</p></div>
      <div class="metric"><span class="text-sm text-slate-500">ข้อผิดพลาด</span><p class="metric-value" :class="store.errors.length ? 'text-red-700' : 'text-primary-700'">{{ store.errors.length }}</p></div>
    </div>
    <div class="mt-5 grid gap-5 xl:grid-cols-[1.15fr_1fr]">
      <section class="card">
        <div class="flex items-center justify-between gap-3"><h2 class="text-lg font-bold">ความพร้อมของข้อมูล</h2><span class="status-chip bg-primary-50 text-primary-700">{{ store.summary.filesReady }}/7 ไฟล์</span></div>
        <div class="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full bg-primary-600 transition-all" :style="{width: (store.summary.filesReady / 7 * 100) + '%'}"></div></div>
        <ul class="mt-4 divide-y divide-slate-100">
          <li v-for="k in TYPE_KEYS" :key="k" class="flex items-center gap-3 py-3">
            <span class="icon-tile !size-9"><FileText class="size-4" /></span>
            <div class="min-w-0 flex-1"><p class="font-semibold">{{ TYPES[k].label }}</p><p class="text-xs text-slate-500">{{ TYPES[k].file }}</p></div>
            <span class="text-xs text-slate-500">{{ store.summary.counts[k] }} แถว</span>
            <CheckCircle2 v-if="store.tables[k]" class="size-5 shrink-0 text-primary-700" /><Circle v-else class="size-5 shrink-0 text-slate-300" />
          </li>
        </ul>
      </section>
      <section class="card">
        <h2 class="text-lg font-bold">ขั้นตอนการทำงาน</h2>
        <p class="mt-1 text-sm text-slate-500">เริ่มจากขั้นตอนที่แนะนำ แล้วทำตามลำดับ</p>
        <RouterLink v-for="(s, i) in steps" :key="s.to" :to="s.to" class="mt-3 flex items-center gap-3 rounded-xl border p-3 transition hover:border-emerald-300 hover:bg-primary-50" :class="stepStatus(i) === 'current' ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200'" :aria-current="stepStatus(i) === 'current' ? 'step' : undefined">
          <span class="icon-tile" :class="stepStatus(i) === 'current' ? '!bg-primary-700 !text-white' : ''"><CheckCircle2 v-if="stepStatus(i) === 'done'" class="size-5" /><component :is="s.icon" v-else class="size-5" /></span>
          <div class="min-w-0 flex-1"><p class="font-semibold">{{ i + 1 }}. {{ s.label }}</p><p class="text-xs text-slate-500">{{ s.detail }}</p></div>
          <span v-if="stepStatus(i) === 'current'" class="status-chip !px-2 bg-primary-700 text-white">ทำต่อ</span>
          <span v-else-if="stepStatus(i) === 'done'" class="text-xs font-semibold text-primary-700">ครบแล้ว</span>
          <span v-else-if="stepStatus(i) === 'available'" class="text-xs font-semibold text-primary-700">เปิดได้</span>
          <ArrowRight v-else class="size-4 shrink-0 text-slate-400" />
        </RouterLink>
      </section>
    </div>
    <WorkspaceBackup />
  </div>
</template>
