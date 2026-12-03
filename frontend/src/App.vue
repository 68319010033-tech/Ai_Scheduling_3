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
  <aside class="sidebar-surface group fixed inset-y-0 left-0 z-30 hidden w-[76px] flex-col overflow-hidden shadow-lg transition-[width] duration-300 hover:w-64 focus-within:w-64 md:flex">
    <div class="flex h-20 shrink-0 items-center gap-3 px-4">
      <span class="sidebar-logo"><CalendarClock class="size-6 shrink-0" /></span>
      <div class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
        <p class="text-sm font-bold text-white">AI Scheduling</p>
        <p class="text-[11px] text-emerald-200/80">ระบบจัดตารางเรียน</p>
      </div>
    </div>
    <div class="mx-4 border-t border-white/10"></div>
    <nav class="flex-1 space-y-2 px-4 py-5" aria-label="ขั้นตอนการทำงาน">
      <RouterLink v-for="s in steps" :key="s.to" :to="s.to" :title="s.label" class="sidebar-link" exact-active-class="sidebar-active">
        <component :is="s.icon" class="size-5 shrink-0" />
        <span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">{{ s.label }}</span>
      </RouterLink>
    </nav>
    <div class="mx-4 border-t border-white/10"></div>
    <button type="button" class="sidebar-link m-4" :disabled="signingOut" aria-label="ออกจากระบบ" title="ออกจากระบบ" @click="logout">
      <LogOut class="size-5 shrink-0" /><span class="whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">ออกจากระบบ</span>
    </button>
  </aside>

  <header class="sidebar-surface fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-3 px-4 shadow-md md:hidden">
    <button class="rounded-lg p-2 text-white hover:bg-white/10" aria-label="เปิดเมนู" :aria-expanded="open" @click="open = true"><Menu class="h-5 w-5" /></button>
    <span class="font-bold text-white">AI Scheduling</span>
  </header>
  <div v-if="open" class="fixed inset-0 z-40 md:hidden" @keydown.esc="open = false">
    <div class="absolute inset-0 bg-slate-900/40" @click="open = false" />
    <div class="sidebar-surface absolute inset-y-0 left-0 flex w-[85vw] max-w-xs flex-col p-4 shadow-xl">
      <div class="mb-5 flex items-center gap-3 border-b border-white/10 pb-4">
        <span class="sidebar-logo"><CalendarClock class="size-6" /></span>
        <div class="min-w-0 flex-1"><p class="font-bold text-white">AI Scheduling</p><p class="text-xs text-emerald-200/80">ระบบจัดตารางเรียน</p></div>
        <button class="rounded-lg p-2 text-white hover:bg-white/10" aria-label="ปิดเมนู" @click="open = false"><X class="h-5 w-5" /></button>
      </div>
      <nav class="flex-1 space-y-2" aria-label="ขั้นตอนการทำงาน">
        <RouterLink v-for="s in steps" :key="s.to" :to="s.to" class="sidebar-link" exact-active-class="sidebar-active">
          <component :is="s.icon" class="h-5 w-5" />{{ s.label }}
        </RouterLink>
      </nav>
      <div class="border-t border-white/10 pt-4">
        <button type="button" class="sidebar-link w-full" :disabled="signingOut" @click="logout"><LogOut class="size-5" />ออกจากระบบ</button>
        <p v-if="signOutError" class="mt-2 text-sm text-red-200" role="alert">{{ signOutError }}</p>
      </div>
    </div>
  </div>

  <main class="px-4 pb-10 pt-20 md:pl-[100px] md:pr-8 md:pt-8">
    <p v-if="signOutError" class="mb-3 text-sm text-red-700" role="alert">{{ signOutError }}</p>
    <RouterView />
  </main>
  </template>
  <p v-else role="status" class="p-6 text-slate-600">กำลังตรวจสอบการเข้าสู่ระบบ…</p>
</template>

<style scoped>
.sidebar-surface {
  background: linear-gradient(165deg, #064e3b 0%, #073d35 48%, #102b29 100%);
  color: white;
}
.sidebar-logo {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 13px;
  color: #d1fae5;
  background: rgba(110, 231, 183, .14);
  border: 1px solid rgba(167, 243, 208, .22);
}
.sidebar-link {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px;
  min-height: 44px;
  border-radius: 12px;
  color: #d1e6df;
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  transition: background .18s, color .18s;
}
.sidebar-link:hover { background: rgba(255, 255, 255, .09); color: white; }
.sidebar-link.sidebar-active {
  color: #073d35;
  background: #a7f3d0;
  font-weight: 700;
}
.sidebar-link:focus-visible { outline-color: #a7f3d0; }
.sidebar-link:disabled { opacity: .5; cursor: not-allowed; }
</style>
