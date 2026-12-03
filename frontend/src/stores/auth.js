import { defineStore } from 'pinia'
import { ref } from 'vue'
import { tr } from '../lib/preferences'

const DEFAULT_TIMEOUT_MS = 60_000

async function requestJson(path, options = {}) {
  const controller = new AbortController()
  const externalSignal = options.signal
  let timedOut = false
  const onExternalAbort = () => controller.abort(externalSignal.reason)
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort(externalSignal.reason)
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, DEFAULT_TIMEOUT_MS)

  let response
  try {
    response = await fetch(path, { ...options, signal: controller.signal, credentials: 'same-origin' })
  } catch (cause) {
    if (timedOut) throw Object.assign(new Error(tr('เซิร์ฟเวอร์ตอบสนองช้าเกินกำหนด กรุณาลองอีกครั้ง', 'Server request timed out. Please try again.')), { code: 'TIMEOUT' })
    throw cause
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }

  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw Object.assign(new Error(data?.error?.message ?? `HTTP ${response.status}`), {
      status: response.status, code: data?.error?.code,
    })
  }
  if (!data) throw new Error(tr('API ไม่ได้ส่งข้อมูล JSON', 'API did not return JSON'))
  return data
}

export const useAuth = defineStore('auth', () => {
  const user = ref(null)
  const sessionError = ref('')
  let initialization, refreshRequest
  let revision = 0

  function refresh() {
    if (!refreshRequest) {
      refreshRequest = requestJson('/api/auth/refresh', { method: 'POST' })
        .then((data) => { user.value = data.user; revision++ })
        .catch((error) => { if (error.status === 401) user.value = null; throw error })
        .finally(() => { refreshRequest = null })
    }
    return refreshRequest
  }

  async function request(path, options) {
    const sentAt = revision
    try {
      return await requestJson(path, options)
    } catch (error) {
      if (error.status !== 401 || options?.signal?.aborted) throw error
      if (sentAt === revision) await refresh()
      if (!user.value) throw error
      return requestJson(path, options).catch((retryError) => {
        if (retryError.status === 401) user.value = null
        throw retryError
      })
    }
  }

  function initialize() {
    initialization ??= request('/api/auth/me')
      .then((data) => {
        user.value = data.user
        sessionError.value = ''
      })
      .catch((error) => {
        if (error.status !== 401) {
          sessionError.value = tr('ตรวจสอบการเข้าสู่ระบบไม่ได้ กรุณาลองเข้าสู่ระบบอีกครั้ง', 'Could not verify session. Please sign in again.')
          initialization = null
        }
      })
    return initialization
  }

  function postAuth(path, body) {
    return requestJson(`/api/auth/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  async function signIn(mode, credentials) {
    const data = await postAuth(mode, credentials)
    if (!data.user?.id) throw new Error(tr('API ไม่ได้ส่งข้อมูลบัญชี', 'API did not return account details'))
    revision++
    user.value = data.user
    sessionError.value = ''
    initialization = Promise.resolve()
  }

  async function logout() {
    if (refreshRequest) await refreshRequest.catch(() => {})
    await requestJson('/api/auth/logout', { method: 'POST' })
    revision++
    user.value = null
    window.google?.accounts?.id?.disableAutoSelect?.()
  }

  return {
    user, sessionError, initialize, signIn, logout, request,
    getConfig: () => requestJson('/api/auth/config'),
    requestReset: (email) => postAuth('forgot-password', { email }),
    resetPassword: (email, code, newPassword) => postAuth('reset-password', { email, code, newPassword }),
  }
})
