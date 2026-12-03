<script setup>
import { computed, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { BookOpen, LayoutDashboard, Upload, ShieldCheck, Cpu, CalendarDays, Download, Menu, X, CalendarClock, LogOut, Moon, Sun, Languages } from 'lucide-vue-next'
import { useAuth } from './stores/auth'
import { useDataset } from './stores/dataset'
import { clearScheduleResult, scheduleResult } from './lib/scheduleResult'
import { isDark, lang, toggleLang, toggleTheme, tr } from './lib/preferences'
import PreferenceControls from './components/PreferenceControls.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuth()
const dataset = useDataset()
const open = ref(false)
const signingOut = ref(false)
const signOutError = ref('')
watch(() => route.fullPath, () => (open.value = false))
watch(() => auth.user?.id, (id, previous) => {
  const result = scheduleResult.value
  if (result && (previous || (id && (result.ownerId || result.id))) && result.ownerId !== id) clearScheduleResult()
  if (previous && id !== previous) dataset.clearAll()
  if (!id && previous && route.name !== 'login') router.replace({ name: 'login', query: { next: route.fullPath } })
}, { immediate: true })
watch([() => dataset.allFilesReady, () => scheduleResult.value], ([ready, result]) => {
  if (!ready && result && result.source !== 'saved') clearScheduleResult()
}, { immediate: true })

async function logout() {
  if (signingOut.value) return
  signingOut.value = true
  signOutError.value = ''
  try { await auth.logout() }
  catch (error) { signOutError.value = `${tr('ออกจากระบบไม่ได้', 'Could not sign out')} · ${error.message}` }
  finally { signingOut.value = false }
}

const steps = computed(() => [
  { to: '/', label: tr('ภาพรวม', 'Dashboard'), icon: LayoutDashboard },
  { to: '/guide', label: tr('คู่มือการใช้งาน', 'User guide'), icon: BookOpen },
  { to: '/upload', label: tr('นำเข้าข้อมูล', 'Upload'), icon: Upload },
  { to: '/validate', label: tr('ตรวจสอบข้อมูล', 'Validate'), icon: ShieldCheck },
  { to: '/generate', label: tr('จัดตาราง', 'Generate'), icon: Cpu },
  { to: '/timetable', label: tr('ตารางเรียน', 'Timetable'), icon: CalendarDays },
  { to: '/export', label: tr('ส่งออก', 'Export'), icon: Download },
])
</script>

<template>
  <RouterView v-if="route.name === 'login'" />
  <template v-else-if="auth.user">
  <aside class="sidebar-surface group fixed inset-y-0 left-0 z-30 hidden w-[76px] flex-col overflow-hidden shadow-lg transition-[width] duration-300 hover:w-64 focus-within:w-64 md:flex">
    <div class="flex h-20 shrink-0 items-center gap-3 px-4">
      <span class="sidebar-logo"><CalendarClock class="size-6 shrink-0" /></span>
      <div class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
        <p class="text-sm font-bold text-white">AI Scheduling</p>
        <p class="text-[11px] text-emerald-200/80">{{ tr('ระบบจัดตารางเรียน', 'Timetable Scheduler') }}</p>
      </div>
    </div>
    <div class="mx-4 border-t border-white/10"></div>
    <nav class="flex-1 space-y-2 px-4 py-5" :aria-label="tr('ขั้นตอนการทำงาน', 'Workflow steps')">
      <RouterLink v-for="s in steps" :key="s.to" :to="s.to" :title="s.label" class="sidebar-link" exact-active-class="sidebar-active">
        <component :is="s.icon" class="size-5 shrink-0" />
        <span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">{{ s.label }}</span>
      </RouterLink>
    </nav>
    <div class="mx-4 border-t border-white/10"></div>
    <div class="space-y-1 px-4 py-3">
      <button
        type="button"
        class="sidebar-link w-full"
        :aria-label="tr('สลับภาษาไทย/อังกฤษ', 'Switch Thai/English language')"
        :title="lang === 'en' ? 'Language: English (click for Thai)' : 'ภาษา: ไทย (คลิกเพื่อเปลี่ยนเป็นอังกฤษ)'"
        @click="toggleLang"
      >
        <Languages class="size-5 shrink-0" />
        <span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">{{ lang === 'en' ? 'Language: EN' : 'ภาษา: ไทย' }}</span>
      </button>
      <button
        type="button"
        class="sidebar-link w-full"
        :aria-pressed="isDark"
        :aria-label="isDark ? tr('เปลี่ยนเป็นโหมดสว่าง', 'Switch to light mode') : tr('เปลี่ยนเป็นโหมดมืด', 'Switch to dark mode')"
        :title="isDark ? tr('โหมดสว่าง', 'Light mode') : tr('โหมดมืด', 'Dark mode')"
        @click="toggleTheme"
      >
        <Sun v-if="isDark" class="size-5 shrink-0" />
        <Moon v-else class="size-5 shrink-0" />
        <span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">{{ isDark ? tr('โหมดสว่าง', 'Light Mode') : tr('โหมดมืด', 'Dark Mode') }}</span>
      </button>
      <button type="button" class="sidebar-link w-full" :disabled="signingOut" :aria-label="tr('ออกจากระบบ', 'Sign out')" :title="tr('ออกจากระบบ', 'Sign out')" @click="logout">
        <LogOut class="size-5 shrink-0" /><span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">{{ tr('ออกจากระบบ', 'Sign out') }}</span>
      </button>
    </div>
  </aside>

  <header class="sidebar-surface fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-3 px-4 shadow-md md:hidden">
    <button class="rounded-lg p-2 text-white hover:bg-white/10" :aria-label="tr('เปิดเมนู', 'Open menu')" :aria-expanded="open" @click="open = true"><Menu class="h-5 w-5" /></button>
    <span class="font-bold text-white">AI Scheduling</span>
  </header>
  <div v-if="open" class="fixed inset-0 z-40 md:hidden" @keydown.esc="open = false">
    <div class="absolute inset-0 bg-slate-900/40" @click="open = false" />
    <div class="sidebar-surface absolute inset-y-0 left-0 flex w-[85vw] max-w-xs flex-col p-4 shadow-xl">
      <div class="mb-5 flex items-center gap-3 border-b border-white/10 pb-4">
        <span class="sidebar-logo"><CalendarClock class="size-6" /></span>
        <div class="min-w-0 flex-1"><p class="font-bold text-white">AI Scheduling</p><p class="text-xs text-emerald-200/80">{{ tr('ระบบจัดตารางเรียน', 'Timetable Scheduler') }}</p></div>
        <button class="rounded-lg p-2 text-white hover:bg-white/10" :aria-label="tr('ปิดเมนู', 'Close menu')" @click="open = false"><X class="h-5 w-5" /></button>
      </div>
      <nav class="flex-1 space-y-2" :aria-label="tr('ขั้นตอนการทำงาน', 'Workflow steps')">
        <RouterLink v-for="s in steps" :key="s.to" :to="s.to" class="sidebar-link" exact-active-class="sidebar-active">
          <component :is="s.icon" class="h-5 w-5" />{{ s.label }}
        </RouterLink>
      </nav>
      <div class="space-y-3 border-t border-white/10 pt-4">
        <PreferenceControls variant="sidebar" />
        <button type="button" class="sidebar-link w-full" :disabled="signingOut" @click="logout"><LogOut class="size-5" />{{ tr('ออกจากระบบ', 'Sign out') }}</button>
      </div>
    </div>
  </div>

  <main class="px-4 pb-10 pt-20 md:pl-[100px] md:pr-8 md:pt-8">
    <ActionModal v-if="signOutError" error @close="signOutError = ''">{{ signOutError }}</ActionModal>
    <RouterView />
  </main>
  </template>
  <p v-else role="status" class="p-6 text-slate-600">{{ tr('กำลังตรวจสอบการเข้าสู่ระบบ…', 'Checking sign-in status…') }}</p>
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
