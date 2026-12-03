<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CalendarClock, Eye, EyeOff } from 'lucide-vue-next'
import { useAuth } from '../stores/auth'
import { clearGoogleCallback, renderGoogleButton } from '../lib/googleIdentity'

const auth = useAuth()
const route = useRoute()
const router = useRouter()
const registering = ref(false)
const recovery = ref('')
const name = ref('')
const email = ref('')
const password = ref('')
const reveal = ref(false)
const busy = ref(false)
const error = ref('')
const notice = ref('')
const code = ref('')
const config = ref(null)
const configFailed = ref(false)
const configLoading = ref(false)
const googleButton = ref(null)
const googleError = ref('')
const heading = ref(null)
const action = computed(() => {
  if (recovery.value === 'request') return 'ลืมรหัสผ่าน'
  if (recovery.value === 'reset') return 'ตั้งรหัสผ่านใหม่'
  return registering.value ? 'สมัครบัญชี' : 'เข้าสู่ระบบ'
})

async function loadConfig() {
  configLoading.value = true
  configFailed.value = false
  try { config.value = await auth.getConfig() }
  catch { configFailed.value = true }
  finally { configLoading.value = false }
}
onMounted(loadConfig)

async function mountGoogle(element) {
  if (!element) return
  googleError.value = ''
  try { await renderGoogleButton(element, config.value.googleClientId, signInGoogle) }
  catch (cause) { if (element.isConnected) googleError.value = cause.message }
}
watch(googleButton, mountGoogle, { flush: 'post' })
onBeforeUnmount(() => clearGoogleCallback(signInGoogle))

function resetFields() {
  password.value = ''
  code.value = ''
  reveal.value = false
  error.value = ''
  notice.value = ''
}

function toggleMode() {
  registering.value = !registering.value
  resetFields()
}

async function showRecovery(step) {
  recovery.value = step
  registering.value = false
  resetFields()
  await nextTick()
  heading.value?.focus()
}

async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await action()
  } catch (cause) {
    error.value = cause.message || 'เชื่อมต่อไม่ได้ กรุณาลองอีกครั้ง'
  } finally {
    busy.value = false
  }
}

async function completeSignIn(mode, payload) {
  await auth.signIn(mode, payload)
  const next = route.query.next
  const resolved = typeof next === 'string' && /^\/(?![/\\])/.test(next) ? router.resolve(next) : null
  await router.replace(resolved?.matched.length && resolved.name !== 'login' ? resolved.fullPath : '/')
}

function signInGoogle(credential) {
  if (!credential || recovery.value) return
  return run(() => completeSignIn('google', { credential }))
}

function submit() {
  return run(async () => {
    const address = email.value.trim()
    if (recovery.value === 'request') {
      await auth.requestReset(address)
      await showRecovery('reset')
      notice.value = 'หากอีเมลนี้อยู่ในระบบ เราได้ส่งรหัสยืนยันให้แล้ว รหัสมีอายุ 15 นาที'
    } else if (recovery.value === 'reset') {
      await auth.resetPassword(address, code.value.trim().toUpperCase(), password.value)
      await showRecovery('')
      notice.value = 'ตั้งรหัสผ่านใหม่แล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่'
    } else {
      const credentials = { email: address, password: password.value }
      if (registering.value) credentials.name = name.value.trim()
      await completeSignIn(registering.value ? 'register' : 'login', credentials)
    }
  })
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
      <h2 ref="heading" tabindex="-1" class="text-2xl font-bold">{{ action }}</h2>
      <p v-if="notice" role="status" class="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-primary-900">{{ notice }}</p>
      <p v-if="configFailed" role="status" class="mt-3 text-sm text-slate-700">
        โหลดตัวเลือกการเข้าสู่ระบบไม่ได้
        <button type="button" class="font-semibold text-primary-700 underline" :disabled="configLoading || busy" @click="loadConfig">ลองโหลดอีกครั้ง</button>
      </p>
      <form v-if="recovery || config?.passwordAuthEnabled !== false" class="mt-5 space-y-4" @submit.prevent="submit">
        <label v-if="registering" class="block font-semibold">
          ชื่อผู้ใช้
          <input v-model="name" autocomplete="name" minlength="2" required class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
        </label>
        <label class="block font-semibold">
          อีเมล
          <input v-model="email" type="email" autocomplete="email" :readonly="recovery === 'reset'" required class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal read-only:bg-slate-50" />
        </label>
        <label v-if="recovery === 'reset'" class="block font-semibold">
          รหัสยืนยันจากอีเมล
          <input v-model.trim="code" required maxlength="6" pattern="[0-9A-Fa-f]{6}" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal uppercase" />
        </label>
        <div v-if="recovery !== 'request'">
          <label for="login-password" class="block font-semibold">{{ recovery === 'reset' ? 'รหัสผ่านใหม่' : 'รหัสผ่าน' }}</label>
          <div class="relative mt-1">
            <input id="login-password" v-model="password" :type="reveal ? 'text' : 'password'" :autocomplete="registering || recovery ? 'new-password' : 'current-password'" :minlength="registering || recovery ? 6 : undefined" required class="block w-full rounded-lg border border-slate-300 py-2 pl-3 pr-12" />
            <button type="button" class="absolute inset-y-0 right-1 px-2 text-slate-700" :aria-label="reveal ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'" @click="reveal = !reveal">
              <EyeOff v-if="reveal" class="size-5" /><Eye v-else class="size-5" />
            </button>
          </div>
        </div>
        <button type="submit" class="btn w-full" :disabled="busy">{{ busy ? 'กำลังดำเนินการ…' : recovery === 'request' ? 'ส่งรหัสยืนยัน' : recovery === 'reset' ? 'บันทึกรหัสผ่านใหม่' : action }}</button>
      </form>
      <p v-if="error || (!notice && !recovery && auth.sessionError)" class="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{{ error || auth.sessionError }}</p>
      <div v-if="recovery" class="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <button type="button" class="font-semibold text-primary-700 underline" :disabled="busy" @click="showRecovery('')">กลับไปเข้าสู่ระบบ</button>
        <button v-if="recovery === 'reset'" type="button" class="font-semibold text-primary-700 underline" :disabled="busy" @click="showRecovery('request')">เปลี่ยนอีเมลหรือขอรหัสใหม่</button>
      </div>
      <template v-else>
        <div v-if="config?.passwordAuthEnabled !== false" class="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <button type="button" class="font-semibold text-primary-700 underline" :disabled="busy" @click="toggleMode">{{ registering ? 'กลับไปเข้าสู่ระบบ' : 'สมัครบัญชีใหม่' }}</button>
          <button v-if="!registering && config?.emailResetEnabled" type="button" class="font-semibold text-primary-700 underline" :disabled="busy" @click="showRecovery('request')">ลืมรหัสผ่าน</button>
        </div>
        <div v-if="config?.googleLoginEnabled && config.googleClientId" class="mt-5 border-t border-slate-200 pt-5">
          <div ref="googleButton" :inert="busy" class="min-h-10" />
          <p v-if="googleError" role="status" class="text-sm text-slate-700">
            {{ googleError }}
            <button type="button" class="font-semibold text-primary-700 underline" :disabled="busy" @click="mountGoogle(googleButton)">ลองอีกครั้ง</button>
          </p>
        </div>
      </template>
    </section>
  </main>
</template>
