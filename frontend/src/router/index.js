import { createRouter, createWebHistory } from 'vue-router'
import { useAuth } from '../stores/auth'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: () => import('../views/DashboardView.vue') },
    { path: '/login', name: 'login', component: () => import('../views/LoginView.vue') },
    { path: '/upload', component: () => import('../views/UploadView.vue') },
    { path: '/validate', component: () => import('../views/ValidateView.vue') },
    { path: '/generate', component: () => import('../views/GenerateView.vue') },
    { path: '/timetable', component: () => import('../views/TimetableView.vue') },
    { path: '/export', component: () => import('../views/ExportView.vue') },
    { path: '/library', component: () => import('../views/LibraryView.vue') },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuth()
  await auth.initialize()
  if (to.name === 'login') return auth.user ? '/' : true
  if (!auth.user) return { name: 'login', query: { next: to.fullPath } }
})

export default router
