import { createRouter, createWebHistory } from 'vue-router'

export default createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: () => import('../views/DashboardView.vue') },
    { path: '/upload', component: () => import('../views/UploadView.vue') },
    { path: '/validate', component: () => import('../views/ValidateView.vue') },
    { path: '/generate', component: () => import('../views/GenerateView.vue') },
    { path: '/timetable', component: () => import('../views/TimetableView.vue') },
    { path: '/export', component: () => import('../views/PendingView.vue'), meta: { title: 'ส่งออกผลลัพธ์', note: 'output.csv, Excel, PDF จะทำหลังได้ผลลัพธ์จริง' } },
  ],
})