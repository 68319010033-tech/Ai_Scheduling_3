import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'

test('GET /api/health returns ok:true in memory mode', async () => {
  const app = createApp({ dbAdapter: 'memory' })
  const server = app.listen(0)
  const { port } = server.address()

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.ok, true)
    assert.equal(body.adapter, 'memory')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('GET /api/auth/config exposes configured auth capabilities', async () => {
  const app = createApp({
    dbAdapter: 'memory',
    googleClientId: 'test-client-id',
    brevoApiKey: 'test-brevo-key',
    brevoSenderEmail: 'noreply@example.com',
  })
  const server = app.listen(0)
  const { port } = server.address()

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/auth/config`)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.passwordAuthEnabled, true)
    assert.equal(body.googleLoginEnabled, true)
    assert.equal(body.googleClientId, 'test-client-id')
    assert.equal(body.emailResetEnabled, true)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
