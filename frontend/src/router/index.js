import { createRouter, createWebHistory } from 'vue-router'
import { useAuth } from '../stores/auth'
import DashboardView from '../views/DashboardView.vue'
import LoginView from '../views/LoginView.vue'
import UploadView from '../views/UploadView.vue'
import ValidateView from '../views/ValidateView.vue'
import GenerateView from '../views/GenerateView.vue'
import TimetableView from '../views/TimetableView.vue'
import GuideView from '../views/GuideView.vue'
import ExportView from '../views/ExportView.vue'

const RELOAD_KEY = 'ai60-chunk-reload'

export function recoverFromChunkError(targetPath) {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0)
    if (Date.now() - last < 15_000) return false
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
  } catch { /* storage unavailable */ }
  if (targetPath) window.location.assign(targetPath)
  else window.location.reload()
  return true
}

export function isChunkLoadError(error) {
  const msg = String(error?.message || error || '')
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS/i.test(msg)
}

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: DashboardView },
    { path: '/login', name: 'login', component: LoginView },
    { path: '/upload', component: UploadView },
    { path: '/validate', component: ValidateView },
    { path: '/generate', component: GenerateView },
    { path: '/timetable', component: TimetableView },
    { path: '/export', component: ExportView },
    { path: '/guide', component: GuideView },
    { path: '/library', redirect: '/validate' },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuth()
  try {
    await auth.initialize()
  } catch { /* handled via auth.sessionError */ }
  if (to.name === 'login') return auth.user ? '/' : true
  if (!auth.user) return { name: 'login', query: { next: to.fullPath } }
})

router.onError((error, to) => {
  if (isChunkLoadError(error)) {
    recoverFromChunkError(to?.fullPath)
  }
})

export default router
