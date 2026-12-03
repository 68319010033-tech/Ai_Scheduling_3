<script setup>
import { ChevronRight, LayoutDashboard } from 'lucide-vue-next'
defineProps({ step: Number, title: String, description: String })
const labels = ['นำเข้าข้อมูล', 'ตรวจสอบ', 'จัดตาราง', 'ตารางเรียน', 'ส่งออก']
const paths = ['/upload', '/validate', '/generate', '/timetable', '/export']
</script>

<template>
  <header class="workflow-header">
    <nav aria-label="ตำแหน่งปัจจุบัน" class="flex items-center gap-2 text-xs font-medium text-slate-500">
      <RouterLink to="/" class="inline-flex items-center gap-1.5 hover:text-primary-700"><LayoutDashboard class="size-4" /> ภาพรวม</RouterLink>
      <ChevronRight class="size-3" />
      <span class="text-primary-700">ขั้นตอน {{ step }} จาก 5</span>
    </nav>
    <div class="mt-4 flex flex-wrap items-end justify-between gap-4">
      <div class="min-w-0">
        <h1 class="text-3xl font-bold tracking-tight sm:text-4xl">{{ title }}</h1>
        <p class="mt-2 max-w-3xl text-sm text-slate-600 sm:text-base">{{ description }}</p>
      </div>
      <slot />
    </div>
    <nav class="workflow-steps mt-6" aria-label="ขั้นตอนจัดตาราง">
      <RouterLink v-for="(label, i) in labels" :key="label" :to="paths[i]" :aria-current="step === i + 1 ? 'step' : undefined" :class="{ current: step === i + 1 }">
        <span class="step-number">{{ i + 1 }}</span><span class="step-label">{{ label }}</span>
      </RouterLink>
    </nav>
  </header>
</template>
