<script setup>
import { ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { LayoutDashboard, Upload, ShieldCheck, Cpu, CalendarDays, Download, Menu, X, CalendarClock, LogOut, FolderOpen } from 'lucide-vue-next'
import { useAuth } from './stores/auth'
import { clearScheduleResult, scheduleResult } from './lib/scheduleResult'

const route = useRoute()
const router = useRouter()
const auth = useAuth()
const open = ref(false)
const signingOut = ref(false)
const signOutError = ref('')
watch(() => route.fullPath, () => (open.value = false))
watch(() => auth.user?.id, (id, previous) => {
  const result = scheduleResult.value
  if (result && (previous || (id && (result.ownerId || result.id))) && result.ownerId !== id) clearScheduleResult()
  if (!id && previous && route.name !== 'login') router.replace({ name: 'login', query: { next: route.fullPath } })
}, { immediate: true })

async function logout() {
  if (signingOut.value) return
  signingOut.value = true
  signOutError.value = ''
  try { await auth.logout() }
  catch (error) { signOutError.value = `ออกจากระบบไม่ได้ · ${error.message}` }
  finally { signingOut.value = false }
}

const steps = [
  { to: '/', label: 'ภาพรวม', icon: LayoutDashboard },
  { to: '/upload', label: 'นำเข้าข้อมูล', icon: Upload },
  { to: '/validate', label: 'ตรวจสอบข้อมูล', icon: ShieldCheck },
  { to: '/generate', label: 'จัดตาราง', icon: Cpu },
  { to: '/timetable', label: 'ตารางเรียน', icon: CalendarDays },
  { to: '/export', label: 'ส่งออก', icon: Download },
  { to: '/library', label: 'คลังข้อมูลและตาราง', icon: FolderOpen },
]
</script>

<template>
  <RouterView v-if="route.name === 'login'" />
  <template v-else-if="auth.user">
  <aside class="group fixed inset-y-0 left-0 z-30 hidden w-[76px] flex-col overflow-hidden border-r border-slate-200 bg-white transition-[width] duration-300 hover:w-64 focus-within:w-64 md:flex">
    <div class="flex h-16 items-center gap-3 px-5 text-primary-900">
      <CalendarClock class="h-6 w-6 shrink-0" />
      <span class="whitespace-nowrap font-bold opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">ระบบจัดตารางเรียน</span>
    </div>
    <nav class="flex-1 space-y-1 px-3 py-2" aria-label="ขั้นตอนการทำงาน">
      <RouterLink v-for="s in steps" :key="s.to" :to="s.to" class="flex items-center gap-3 rounded-lg px-3 py-2.5 text-slate-600 hover:bg-slate-50" exact-active-class="!bg-primary-50 !text-primary-700 font-semibold">
        <component :is="s.icon" class="h-5 w-5 shrink-0" />
        <span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">{{ s.label }}</span>
      </RouterLink>
    </nav>
    <button type="button" class="m-3 flex items-center gap-3 rounded-lg px-3 py-2.5 text-slate-700 hover:bg-slate-50" :disabled="signingOut" aria-label="ออกจากระบบ" @click="logout">
      <LogOut class="size-5 shrink-0" /><span class="whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">ออกจากระบบ</span>
    </button>
  </aside>

  <header class="fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200 bg-white px-4 md:hidden">
    <button class="rounded-lg p-2 hover:bg-slate-100" aria-label="เปิดเมนู" @click="open = true"><Menu class="h-5 w-5" /></button>
    <span class="font-bold text-primary-900">ระบบจัดตารางเรียน</span>
  </header>
  <div v-if="open" class="fixed inset-0 z-40 md:hidden">
    <div class="absolute inset-0 bg-slate-900/40" @click="open = false" />
    <div class="absolute inset-y-0 left-0 w-[85vw] max-w-xs bg-white p-4 shadow-xl">
      <button class="mb-2 rounded-lg p-2 hover:bg-slate-100" aria-label="ปิดเมนู" @click="open = false"><X class="h-5 w-5" /></button>
      <nav class="space-y-1">
        <RouterLink v-for="s in steps" :key="s.to" :to="s.to" class="flex items-center gap-3 rounded-lg px-3 py-3 text-slate-700 hover:bg-slate-50">
          <component :is="s.icon" class="h-5 w-5" />{{ s.label }}
        </RouterLink>
      </nav>
      <button type="button" class="btn-ghost mt-4" :disabled="signingOut" @click="logout"><LogOut class="size-5" />ออกจากระบบ</button>
      <p v-if="signOutError" class="mt-2 text-sm text-red-700" role="alert">{{ signOutError }}</p>
    </div>
  </div>

  <main class="px-4 pb-10 pt-20 md:pl-[100px] md:pr-8 md:pt-8">
    <p v-if="signOutError" class="mb-3 text-sm text-red-700" role="alert">{{ signOutError }}</p>
    <RouterView />
  </main>
  </template>
  <p v-else role="status" class="p-6 text-slate-600">กำลังตรวจสอบการเข้าสู่ระบบ…</p>
</template>
