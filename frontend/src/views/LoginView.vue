<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CalendarClock, Eye, EyeOff } from 'lucide-vue-next'
import { useAuth } from '../stores/auth'

const auth = useAuth()
const route = useRoute()
const router = useRouter()
const registering = ref(false)
const name = ref('')
const email = ref('')
const password = ref('')
const reveal = ref(false)
const busy = ref(false)
const error = ref('')
const action = computed(() => registering.value ? 'สมัครบัญชี' : 'เข้าสู่ระบบ')

function toggleMode() {
  registering.value = !registering.value
  password.value = ''
  error.value = ''
}

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const credentials = { email: email.value.trim(), password: password.value }
    if (registering.value) credentials.name = name.value.trim()
    await auth.signIn(registering.value ? 'register' : 'login', credentials)
    const next = route.query.next
    const destination = typeof next === 'string' && /^\/(?![/\\])/.test(next) && router.resolve(next).matched.length && router.resolve(next).name !== 'login' ? next : '/'
    await router.replace(destination)
  } catch (cause) {
    error.value = cause.message || 'เชื่อมต่อไม่ได้ กรุณาลองอีกครั้ง'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="mx-auto grid min-h-dvh w-full max-w-6xl items-center gap-8 px-5 py-8 md:grid-cols-[1.1fr_1fr] md:gap-12 md:px-10">
    <div class="rounded-2xl bg-primary-900 px-6 py-8 text-white md:px-10 md:py-14">
      <CalendarClock class="mb-5 size-9" aria-hidden="true" />
      <h1 class="text-2xl font-bold !text-white md:text-4xl">ระบบจัดตารางเรียน</h1>
      <p class="mt-3 max-w-sm text-emerald-50">นำเข้าข้อมูล จัดตารางเรียน และส่งออกตารางของกลุ่มเรียน ครู และห้อง</p>
      <div class="mt-8 hidden gap-2 md:grid" aria-hidden="true">
        <div v-for="(line, index) in [[1, 1, 0, 2, 2], [0, 2, 2, 0, 1], [2, 0, 1, 1, 0]]" :key="index" class="grid grid-cols-5 gap-2">
          <div v-for="(cell, col) in line" :key="col" class="h-9 rounded-md" :class="['bg-white/10', 'bg-emerald-300/55', 'bg-teal-100/30'][cell]" />
        </div>
      </div>
    </div>

    <section class="rounded-2xl border border-slate-200 bg-white p-6 md:p-8">
      <h2 class="text-2xl font-bold">{{ action }}</h2>
      <form class="mt-5 space-y-4" @submit.prevent="submit">
        <label v-if="registering" class="block font-semibold">
          ชื่อผู้ใช้
          <input v-model="name" autocomplete="name" minlength="2" required class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
        </label>
        <label class="block font-semibold">
          อีเมล
          <input v-model="email" type="email" autocomplete="email" required class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
        </label>
        <div>
          <label for="login-password" class="block font-semibold">รหัสผ่าน</label>
          <div class="relative mt-1">
            <input id="login-password" v-model="password" :type="reveal ? 'text' : 'password'" :autocomplete="registering ? 'new-password' : 'current-password'" :minlength="registering ? 6 : undefined" required class="block w-full rounded-lg border border-slate-300 py-2 pl-3 pr-12" />
            <button type="button" class="absolute inset-y-0 right-1 px-2 text-slate-700" :aria-label="reveal ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'" @click="reveal = !reveal">
              <EyeOff v-if="reveal" class="size-5" /><Eye v-else class="size-5" />
            </button>
          </div>
        </div>
        <p v-if="error || auth.sessionError" class="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{{ error || auth.sessionError }}</p>
        <button type="submit" class="btn w-full" :disabled="busy">{{ busy ? 'กำลังดำเนินการ…' : action }}</button>
      </form>
      <button type="button" class="mt-4 font-semibold text-primary-700 underline underline-offset-4" :disabled="busy" @click="toggleMode">{{ registering ? 'กลับไปเข้าสู่ระบบ' : 'สมัครบัญชีใหม่' }}</button>
    </section>
  </main>
</template>
