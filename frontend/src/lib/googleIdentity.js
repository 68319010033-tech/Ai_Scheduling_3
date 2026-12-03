let sdkPromise
let activeClient
let handleCredential

export async function renderGoogleButton(element, clientId, callback, options = {}) {
  if (!window.google?.accounts?.id) {
    sdkPromise ??= new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.onload = resolve
      script.onerror = () => {
        script.remove()
        sdkPromise = null
        reject(new Error(options.locale === 'en' ? 'Failed to load Google button' : 'โหลดปุ่ม Google ไม่สำเร็จ'))
      }
      document.head.append(script)
    })
    await sdkPromise
  }
  if (!element.isConnected) return
  const identity = window.google?.accounts?.id
  if (!identity) throw new Error(options.locale === 'en' ? 'Failed to load Google button' : 'โหลดปุ่ม Google ไม่สำเร็จ')
  if (activeClient !== clientId) {
    identity.initialize({
      client_id: clientId,
      callback: ({ credential }) => handleCredential?.(credential),
      ux_mode: 'popup',
    })
    activeClient = clientId
  }
  handleCredential = callback
  element.innerHTML = ''
  identity.renderButton(element, {
    theme: options.dark ? 'filled_black' : 'outline',
    size: 'large',
    text: 'continue_with',
    locale: options.locale === 'en' ? 'en' : 'th',
    width: Math.min(400, Math.floor(element.clientWidth)),
  })
}

export function clearGoogleCallback(callback) {
  if (handleCredential === callback) handleCredential = null
}
