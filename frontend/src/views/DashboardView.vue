<script setup>
import { computed } from 'vue'
import { BookOpen, CheckCircle2, Circle, ArrowRight, CalendarDays, FileText, ShieldCheck, Cpu, Download, UploadCloud } from 'lucide-vue-next'
import { useDataset } from '../stores/dataset'
import { TYPES, TYPE_KEYS } from '../lib/schema'
import { scheduleResult } from '../lib/scheduleResult'
import { tr, typeLabel } from '../lib/preferences'
import PreferenceControls from '../components/PreferenceControls.vue'

const store = useDataset()
const next = computed(() => {
  if (!store.allFilesReady) {
    return {
      to: '/upload',
      label: tr('นำเข้าข้อมูล', 'Upload Data'),
      hint: tr(`นำเข้าแล้ว ${store.summary.filesReady} จาก 7 ไฟล์`, `${store.summary.filesReady} of 7 files uploaded`),
    }
  }
  if (store.errors.length) {
    return {
      to: '/validate',
      label: tr('แก้ไขข้อผิดพลาด', 'Fix Validation Errors'),
      hint: tr(`พบข้อผิดพลาด ${store.errors.length} รายการที่ต้องแก้ก่อนจัดตาราง`, `${store.errors.length} blocking error(s) must be resolved before generating`),
    }
  }
  return {
    to: '/generate',
    label: tr('จัดตาราง', 'Generate Timetable'),
    hint: tr('ข้อมูลพร้อมแล้ว', 'Dataset is validated and ready'),
  }
})
const steps = computed(() => [
  { to: '/upload', label: tr('นำเข้าข้อมูล', 'Upload Data'), icon: UploadCloud, detail: tr('เตรียมไฟล์ CSV ทั้ง 7 ประเภท', 'Import all 7 CSV input tables') },
  { to: '/validate', label: tr('ตรวจสอบข้อมูล', 'Validate Data'), icon: ShieldCheck, detail: tr('แก้ไขข้อมูลก่อนคำนวณ', 'Review and fix issues before solving') },
  { to: '/generate', label: tr('จัดตาราง', 'Generate Schedule'), icon: Cpu, detail: tr('กำหนดเงื่อนไขและเริ่มประมวลผล', 'Select rules and run the AI solver') },
  { to: '/timetable', label: tr('ดูตารางเรียน', 'View Timetable'), icon: CalendarDays, detail: tr('ดูผลตามกลุ่ม ครู หรือห้อง', 'Browse by class group, teacher, or room') },
  { to: '/export', label: tr('ส่งออก', 'Export Results'), icon: Download, detail: tr('ตรวจผลและดาวน์โหลดไฟล์', 'Verify constraints and export files') },
])
const currentStep = computed(() => steps.value.findIndex(s => s.to === next.value.to))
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
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p class="section-label">{{ tr('พื้นที่ทำงาน / AI60-03', 'WORKSPACE / AI60-03') }}</p>
        <h1 class="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{{ tr('ภาพรวมการจัดตารางเรียน', 'Timetable Scheduling Overview') }}</h1>
        <p class="mt-2 text-slate-600">{{ tr('จัดการข้อมูลและติดตามความคืบหน้าของตารางเรียนในที่เดียว', 'Manage input datasets and track timetable progress in one place') }}</p>
      </div>
      <PreferenceControls variant="surface" />
    </div>
    <section class="relative mt-6 overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-700 p-6 text-white sm:p-9">
      <CalendarDays aria-hidden="true" class="pointer-events-none absolute -right-8 -top-12 size-64 rotate-12 text-white/10" />
      <div class="relative max-w-2xl">
        <span class="status-chip bg-white/15 text-emerald-50">{{ tr('ขั้นตอนถัดไป', 'Next Step') }}</span>
        <h2 class="mt-4 text-2xl font-bold !text-white sm:text-3xl">{{ next.label }}</h2>
        <p class="mt-2 text-emerald-100">{{ next.hint }}</p>
        <div class="mt-6 flex flex-wrap gap-3">
          <RouterLink :to="next.to" class="btn-ghost hero-primary-btn !border-white !text-primary-900">{{ next.label }} <ArrowRight class="size-4" /></RouterLink>
          <RouterLink v-if="scheduleResult?.rows.length" to="/timetable" class="btn-ghost !border-white/30 !bg-white/10 !text-white">{{ tr('เปิดตารางล่าสุด', 'Open Latest Timetable') }}</RouterLink>
        </div>
      </div>
    </section>
    <RouterLink to="/guide" class="card group mt-5 flex items-center gap-4 transition hover:border-emerald-400 focus-visible:outline-2 focus-visible:outline-primary-700">
      <span class="icon-tile shrink-0"><BookOpen class="size-5" aria-hidden="true" /></span>
      <div class="min-w-0 flex-1">
        <h2 class="text-lg font-bold group-hover:underline">{{ tr('คู่มือการใช้งาน', 'User guide') }}</h2>
        <p class="text-sm text-slate-600">{{ tr('ดูวิธีนำเข้าไฟล์ ตรวจข้อมูล จัดตาราง และส่งออกผลลัพธ์', 'Learn how to import files, check data, generate a timetable and export results.') }}</p>
      </div>
      <ArrowRight class="size-5 shrink-0 text-primary-700" aria-hidden="true" />
    </RouterLink>
    <div class="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div class="metric"><span class="text-sm text-slate-500">{{ tr('ไฟล์ข้อมูล', 'Input Files') }}</span><p class="metric-value text-primary-900">{{ store.summary.filesReady }}<span class="text-lg text-slate-400"> / 7</span></p></div>
      <div class="metric"><span class="text-sm text-slate-500">{{ tr('รายการลงทะเบียน', 'Registrations') }}</span><p class="metric-value">{{ store.summary.registrations }}</p></div>
      <div class="metric"><span class="text-sm text-slate-500">{{ tr('คาบต่อสัปดาห์', 'Periods / Week') }}</span><p class="metric-value">{{ store.summary.periods }}</p></div>
      <div class="metric"><span class="text-sm text-slate-500">{{ tr('ข้อผิดพลาด', 'Errors') }}</span><p class="metric-value" :class="store.errors.length ? 'text-red-700' : 'text-primary-700'">{{ store.errors.length }}</p></div>
    </div>
    <div class="mt-5 grid gap-5 xl:grid-cols-[1.15fr_1fr]">
      <section class="card">
        <div class="flex items-center justify-between gap-3"><h2 class="text-lg font-bold">{{ tr('ความพร้อมของข้อมูล', 'Dataset Readiness') }}</h2><span class="status-chip bg-primary-50 text-primary-700">{{ store.summary.filesReady }}/7 {{ tr('ไฟล์', 'files') }}</span></div>
        <div class="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full bg-primary-600 transition-all" :style="{width: (store.summary.filesReady / 7 * 100) + '%'}"></div></div>
        <ul class="mt-4 divide-y divide-slate-100">
          <li v-for="k in TYPE_KEYS" :key="k" class="flex items-center gap-3 py-3">
            <span class="icon-tile !size-9"><FileText class="size-4" /></span>
            <div class="min-w-0 flex-1"><p class="font-semibold">{{ typeLabel(k) }}</p><p class="text-xs text-slate-500">{{ TYPES[k].file }}</p></div>
            <span class="text-xs text-slate-500">{{ store.summary.counts[k] }} {{ tr('แถว', 'rows') }}</span>
            <CheckCircle2 v-if="store.tables[k]" class="size-5 shrink-0 text-primary-700" /><Circle v-else class="size-5 shrink-0 text-slate-300" />
          </li>
        </ul>
      </section>
      <section class="card">
        <h2 class="text-lg font-bold">{{ tr('ขั้นตอนการทำงาน', 'Workflow Steps') }}</h2>
        <p class="mt-1 text-sm text-slate-500">{{ tr('เริ่มจากขั้นตอนที่แนะนำ แล้วทำตามลำดับ', 'Start from the recommended step and proceed in order') }}</p>
        <RouterLink v-for="(s, i) in steps" :key="s.to" :to="s.to" class="mt-3 flex items-center gap-3 rounded-xl border p-3 transition hover:border-emerald-300 hover:bg-primary-50" :class="stepStatus(i) === 'current' ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200'" :aria-current="stepStatus(i) === 'current' ? 'step' : undefined">
          <span class="icon-tile" :class="stepStatus(i) === 'current' ? '!bg-primary-700 !text-white' : ''"><CheckCircle2 v-if="stepStatus(i) === 'done'" class="size-5" /><component :is="s.icon" v-else class="size-5" /></span>
          <div class="min-w-0 flex-1"><p class="font-semibold">{{ i + 1 }}. {{ s.label }}</p><p class="text-xs text-slate-500">{{ s.detail }}</p></div>
          <span v-if="stepStatus(i) === 'current'" class="status-chip !px-2 bg-primary-700 text-white">{{ tr('ทำต่อ', 'Continue') }}</span>
          <span v-else-if="stepStatus(i) === 'done'" class="text-xs font-semibold text-primary-700">{{ tr('ครบแล้ว', 'Done') }}</span>
          <span v-else-if="stepStatus(i) === 'available'" class="text-xs font-semibold text-primary-700">{{ tr('เปิดได้', 'Ready') }}</span>
          <ArrowRight v-else class="size-4 shrink-0 text-slate-400" />
        </RouterLink>
      </section>
    </div>
  </div>
</template>
