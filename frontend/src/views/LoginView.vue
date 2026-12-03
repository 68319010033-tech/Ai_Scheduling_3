<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CalendarClock, Eye, EyeOff, LockKeyhole, Mail, UserRound } from 'lucide-vue-next'
import { useAuth } from '../stores/auth'
import { clearGoogleCallback, renderGoogleButton } from '../lib/googleIdentity'
import { isDark, lang, tr } from '../lib/preferences'
import PreferenceControls from '../components/PreferenceControls.vue'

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
const validationMessages = {
  name: ['กรุณากรอกชื่อผู้ใช้อย่างน้อย 2 ตัวอักษร', 'Enter a name with at least 2 characters.'],
  email: ['กรุณากรอกอีเมล', 'Enter your email address.'],
  password: ['กรุณากรอกรหัสผ่าน', 'Enter your password.'],
  code: ['กรุณากรอกรหัสยืนยัน', 'Enter the verification code.'],
  emailFormat: ['กรุณากรอกอีเมลให้ถูกต้อง เช่น name@example.com', 'Enter a valid email address, such as name@example.com.'],
  passwordLength: ['กรุณากรอกรหัสผ่านอย่างน้อย 6 ตัวอักษร', 'Enter a password with at least 6 characters.'],
  codeFormat: ['กรุณากรอกรหัสยืนยัน 6 ตัวตามที่ได้รับทางอีเมล', 'Enter the 6-character code from your email.'],
  duplicate: ['อีเมลนี้ถูกใช้งานแล้ว', 'This email address is already in use.'],
}
const fieldIssue = ref({})
const fieldError = computed(() => Object.fromEntries(
  Object.entries(fieldIssue.value).map(([field, key]) => [field, tr(...validationMessages[key])])
))
const notice = ref('')
const code = ref('')
const config = ref(null)
const configFailed = ref(false)
const configLoading = ref(false)
const googleButton = ref(null)
const googleError = ref('')
const heading = ref(null)
const orbits = [273, 334, 405, 486, 580, 685, 805]
const action = computed(() => {
  if (recovery.value === 'request') return tr('ลืมรหัสผ่าน', 'Forgot Password')
  if (recovery.value === 'reset') return tr('ตั้งรหัสผ่านใหม่', 'Reset Password')
  return registering.value ? tr('สมัครบัญชี', 'Create Account') : tr('เข้าสู่ระบบ', 'Sign In')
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
  if (!element || !config.value?.googleClientId) return
  googleError.value = ''
  try { await renderGoogleButton(element, config.value.googleClientId, signInGoogle, { locale: lang.value, dark: isDark.value }) }
  catch (cause) { if (element.isConnected) googleError.value = cause.message }
}
watch([googleButton, lang, isDark], ([element]) => mountGoogle(element), { flush: 'post' })
onBeforeUnmount(() => clearGoogleCallback(signInGoogle))

function resetFields() {
  password.value = ''
  code.value = ''
  reveal.value = false
  fieldIssue.value = {}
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

async function run(fn) {
  if (busy.value) return
  busy.value = true
  fieldIssue.value = {}
  error.value = ''
  try {
    await fn()
  } catch (cause) {
    if (cause.code === 'EMAIL_ALREADY_EXISTS') {
      fieldIssue.value = { email: 'duplicate' }
      return
    }
    error.value = cause.message || tr('เชื่อมต่อไม่ได้ กรุณาลองอีกครั้ง', 'Unable to connect. Please try again.')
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

function submit(event) {
  fieldIssue.value = {}
  error.value = ''
  for (const input of event.currentTarget.querySelectorAll('input')) {
    const invalidName = input.name === 'name' && input.value.trim().length < 2
    if (invalidName || !input.validity.valid) {
      let key = input.name
      if (input.validity.typeMismatch) key = 'emailFormat'
      if (input.validity.patternMismatch) key = 'codeFormat'
      if (input.name === 'password' && input.validity.tooShort) key = 'passwordLength'
      fieldIssue.value = { [input.name]: key }
      input.focus()
      return
    }
  }
  if (recovery.value && !config.value?.emailResetEnabled) return
  return run(async () => {
    const address = email.value.trim()
    if (recovery.value === 'request') {
      await auth.requestReset(address)
      await showRecovery('reset')
      notice.value = tr(
        'หากอีเมลนี้อยู่ในระบบ เราได้ส่งรหัสยืนยันให้แล้ว รหัสมีอายุ 15 นาที',
        'If this email exists in the system, a verification code has been sent (valid for 15 minutes).'
      )
    } else if (recovery.value === 'reset') {
      await auth.resetPassword(address, code.value.trim().toUpperCase(), password.value)
      await showRecovery('')
      notice.value = tr(
        'ตั้งรหัสผ่านใหม่แล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่',
        'Password updated. Please sign in with your new password.'
      )
    } else {
      const credentials = { email: address, password: password.value }
      if (registering.value) credentials.name = name.value.trim()
      await completeSignIn(registering.value ? 'register' : 'login', credentials)
    }
  })
}
</script>

<template>
  <main class="auth-page relative isolate grid min-h-dvh place-items-center overflow-hidden px-4 py-14 sm:px-8 sm:py-12">
    <div class="fixed right-4 top-4 z-20 sm:right-6 sm:top-6">
      <PreferenceControls variant="floating" />
    </div>
    <svg viewBox="0 0 1800 1800" class="auth-orbits pointer-events-none absolute left-1/2 top-1/2 -z-10 -translate-1/2" aria-hidden="true">
      <defs>
        <linearGradient id="auth-orbit-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop stop-color="#99f6d4" /><stop offset="1" stop-color="#34d399" />
        </linearGradient>
      </defs>
      <g v-for="(radius, index) in orbits" :key="radius" fill="none">
        <circle cx="900" cy="900" :r="radius" stroke="#a7f3d0" stroke-opacity=".21" />
        <circle cx="900" cy="900" :r="radius" pathLength="100" class="auth-orbit-arc" stroke="url(#auth-orbit-gradient)" :stroke-dasharray="`${9 + index % 3 * 4} 100`" :style="{ '--orbit-offset': `${index * 57}deg`, '--orbit-duration': `${36 + index * 7}s`, animationDirection: index % 2 ? 'reverse' : 'normal' }" />
      </g>
    </svg>
    <section class="auth-panel w-full max-w-[460px] rounded-2xl border border-emerald-100 bg-white px-5 py-7 sm:px-9 sm:py-9" aria-labelledby="auth-heading">
      <header class="text-center">
        <span class="mx-auto mb-3 grid size-12 place-items-center rounded-xl bg-primary-50 text-primary-900">
          <CalendarClock class="size-6" aria-hidden="true" />
        </span>
        <p class="text-xl font-bold tracking-tight text-primary-900 sm:text-2xl">AI Scheduling System</p>
        <p class="mt-1 text-sm font-semibold text-primary-700">{{ tr('ระบบจัดตารางเรียนและตารางสอนอัตโนมัติ', 'Automated Timetable Scheduling System') }}</p>
        <p class="mt-2 text-xs leading-relaxed text-slate-500 sm:text-sm">{{ tr('ช่วยจัดตารางครู ห้องเรียน และรายวิชาได้ง่ายขึ้น', 'Organize teachers, rooms, and class schedules effortlessly') }}</p>
        <div class="my-5 border-t border-slate-200"></div>
        <h1 id="auth-heading" ref="heading" tabindex="-1" class="text-xl font-bold focus:outline-none sm:text-2xl">{{ action }}</h1>
      </header>
      <p v-if="notice" role="status" class="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-primary-900">{{ notice }}</p>
      <p v-if="configFailed" role="status" class="mt-3 text-sm text-slate-700">
        {{ tr('โหลดตัวเลือกการเข้าสู่ระบบไม่ได้', 'Could not load sign-in options') }}
        <button type="button" class="font-semibold text-primary-700 underline" :disabled="configLoading || busy" @click="loadConfig">{{ tr('ลองโหลดอีกครั้ง', 'Retry') }}</button>
      </p>
      <div v-if="recovery && !config?.emailResetEnabled" role="status" class="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        {{ configLoading
          ? tr('กำลังตรวจสอบบริการส่งอีเมล…', 'Checking email service…')
          : tr('ขณะนี้ระบบส่งรหัสทางอีเมลยังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแลระบบ', 'Email password recovery is currently unavailable. Please contact an administrator.') }}
      </div>
      <form v-if="(recovery && config?.emailResetEnabled) || (!recovery && config?.passwordAuthEnabled !== false)" class="mt-6 space-y-4" novalidate @submit.prevent="submit" @input="fieldIssue = {}; error = ''">
        <label v-if="registering" class="block font-semibold">
          {{ tr('ชื่อผู้ใช้', 'Full Name') }}
          <span class="relative mt-1 block">
            <UserRound class="pointer-events-none absolute left-3 top-1/2 size-[18px] -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <input name="name" :aria-invalid="!!fieldError.name" :aria-describedby="fieldError.name ? 'auth-name-error' : undefined" v-model="name" autocomplete="name" minlength="2" required class="auth-input pl-10" />
          </span>
        <span v-if="fieldError.name" id="auth-name-error" role="alert" class="mt-1 block text-sm font-normal text-red-700">{{ fieldError.name }}</span>
        </label>
        <label class="block font-semibold">
          {{ tr('อีเมล', 'Email') }}
          <span class="relative mt-1 block">
            <Mail class="pointer-events-none absolute left-3 top-1/2 size-[18px] -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <input name="email" :aria-invalid="!!fieldError.email" :aria-describedby="fieldError.email ? 'auth-email-error' : undefined" v-model="email" type="email" autocomplete="email" :readonly="recovery === 'reset'" required class="auth-input pl-10 read-only:bg-slate-50" />
          </span>
        <span v-if="fieldError.email" id="auth-email-error" role="alert" class="mt-1 block text-sm font-normal text-red-700">{{ fieldError.email }}</span>
        </label>
        <label v-if="recovery === 'reset'" class="block font-semibold">
          {{ tr('รหัสยืนยันจากอีเมล', 'Email Verification Code') }}
          <input name="code" :aria-invalid="!!fieldError.code" :aria-describedby="fieldError.code ? 'auth-code-error' : undefined" v-model.trim="code" required maxlength="6" pattern="[0-9A-Fa-f]{6}" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" class="auth-input mt-1 uppercase" />
        <span v-if="fieldError.code" id="auth-code-error" role="alert" class="mt-1 block text-sm font-normal text-red-700">{{ fieldError.code }}</span>
        </label>
        <div v-if="recovery !== 'request'">
          <div class="flex flex-wrap items-center justify-between gap-x-2">
            <label for="login-password" class="font-semibold">{{ recovery === 'reset' ? tr('รหัสผ่านใหม่', 'New Password') : tr('รหัสผ่าน', 'Password') }}</label>
            <button v-if="!recovery && !registering" type="button" class="min-h-8 font-semibold text-primary-700 underline underline-offset-4" :disabled="busy" @click="showRecovery('request')">{{ tr('ลืมรหัสผ่าน', 'Forgot password?') }}</button>
          </div>
          <div class="relative mt-1">
            <LockKeyhole class="pointer-events-none absolute left-3 top-1/2 size-[18px] -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <input id="login-password" name="password" :aria-invalid="!!fieldError.password" :aria-describedby="fieldError.password ? 'auth-password-error' : undefined" v-model="password" :type="reveal ? 'text' : 'password'" :autocomplete="registering || recovery ? 'new-password' : 'current-password'" :minlength="registering || recovery ? 6 : undefined" required class="auth-input pl-10 pr-12" />
            <button type="button" class="absolute inset-y-1 right-1 grid w-10 place-items-center rounded-md text-slate-700 hover:bg-primary-50" aria-controls="login-password" :aria-label="reveal ? tr('ซ่อนรหัสผ่าน', 'Hide password') : tr('แสดงรหัสผ่าน', 'Show password')" @click="reveal = !reveal">
              <EyeOff v-if="reveal" class="size-5" /><Eye v-else class="size-5" />
            </button>
          </div><span v-if="fieldError.password" id="auth-password-error" role="alert" class="mt-1 block text-sm font-normal text-red-700">{{ fieldError.password }}</span>
        
        </div>
        <button type="submit" class="btn w-full" :disabled="busy">
          {{ busy
            ? tr('กำลังดำเนินการ…', 'Please wait…')
            : recovery === 'request'
              ? tr('ส่งรหัสยืนยัน', 'Send Verification Code')
              : recovery === 'reset'
                ? tr('บันทึกรหัสผ่านใหม่', 'Save New Password')
                : action }}
        </button>
      </form>
      <p v-if="error || (!notice && !recovery && auth.sessionError)" role="alert" class="mt-2 text-sm text-red-700">{{ error || auth.sessionError }}</p>
      <div v-if="recovery" class="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <button type="button" class="font-semibold text-primary-700 underline" :disabled="busy" @click="showRecovery('')">{{ tr('กลับไปเข้าสู่ระบบ', 'Back to sign in') }}</button>
        <button v-if="recovery === 'reset'" type="button" class="font-semibold text-primary-700 underline" :disabled="busy" @click="showRecovery('request')">{{ tr('เปลี่ยนอีเมลหรือขอรหัสใหม่', 'Change email or resend code') }}</button>
      </div>
      <template v-else>
        <div v-if="config?.googleLoginEnabled && config.googleClientId" class="mt-5 border-t border-slate-200 pt-5">
          <div class="google-signin mx-auto w-full max-w-[400px]" :class="{ 'google-signin-dark': isDark }">
            <div ref="googleButton" :inert="busy" class="flex min-h-10 w-full justify-center" />
          </div>
          <p v-if="googleError" role="status" class="text-sm text-slate-700">
            {{ googleError }}
            <button type="button" class="font-semibold text-primary-700 underline" :disabled="busy" @click="mountGoogle(googleButton)">{{ tr('ลองอีกครั้ง', 'Try again') }}</button>
          </p>
        </div>
        <div v-if="config?.passwordAuthEnabled !== false" class="mt-5 text-center text-sm text-slate-600">
          <span>{{ registering ? tr('มีบัญชีแล้ว', 'Already have an account?') : tr('ยังไม่มีบัญชี', 'Need an account?') }}</span>
          <button type="button" class="ml-2 min-h-8 font-semibold text-primary-700 underline underline-offset-4" :disabled="busy" @click="toggleMode">{{ registering ? tr('กลับไปเข้าสู่ระบบ', 'Sign in') : tr('สมัครบัญชีใหม่', 'Create account') }}</button>
        </div>
      </template>
    </section>
  </main>
</template>

<style scoped>
.google-signin-dark {
  color-scheme: only light;
  overflow: hidden;
  border-radius: 4px;
  background: #202124;
}
.google-signin-dark:focus-within { outline: 2px solid #6ee7b7; outline-offset: 2px; }
.google-signin-dark :deep(iframe) { border: 0; background: transparent; }

.auth-page { background: radial-gradient(ellipse at 50% 48%, #087158 0%, #064e3b 46%, #032c22 100%); }
.auth-orbits { width: max(100vw, 1120px); max-width: none; aspect-ratio: 1; }
.auth-orbit-arc {
  stroke-width: 1.8;
  stroke-linecap: round;
  opacity: .72;
  transform-origin: 50% 50%;
  transform: rotate(var(--orbit-offset));
  animation: orbit var(--orbit-duration) linear infinite;
}
.auth-panel { box-shadow: 0 24px 84px #01291e65; }
.auth-input {
  display: block;
  width: 100%;
  min-height: 3rem;
  padding: .5rem .75rem;
  border: 1px solid #cbd5e1;
  border-radius: .5rem;
  color: #0f172a;
  font-weight: 400;
}
.auth-input.pl-10 { padding-left: 2.5rem; }
.auth-input.pr-12 { padding-right: 3rem; }
.auth-input:focus { border-color: var(--color-primary-700); outline-offset: 2px; }
#login-password::-ms-reveal { display: none; }
@keyframes orbit {
  to { transform: rotate(calc(var(--orbit-offset) + 1turn)); }
}
@media (prefers-reduced-motion: reduce) {
  .auth-orbit-arc { animation: none; }
}
</style>
