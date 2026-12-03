import crypto from 'node:crypto'
import express from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { AppError } from '../lib/errors.js'
import { newId } from '../lib/store.js'
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  publicUser,
} from '../middleware/auth.js'

const ACCESS_TTL_SEC = 2 * 60 * 60
const REFRESH_TTL_SEC = 7 * 24 * 60 * 60
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function cookieOptions(config, maxAgeSec) {
  const sameSite = config.cookieSameSite || (config.isProd ? 'none' : 'lax')
  const secure = sameSite === 'none' ? true : config.isProd
  return {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
    maxAge: maxAgeSec * 1000,
  }
}

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase()
}

export function createAuthRouter({ config, store, requireAuth }) {
  const router = express.Router()

  async function issueSession(res, user) {
    const tokenId = newId('rt')
    const now = new Date().toISOString()
    const expiresAt = new Date(Date.now() + REFRESH_TTL_SEC * 1000).toISOString()

    await store.set('refreshTokens', tokenId, {
      id: tokenId,
      ownerId: String(user.id),
      createdAt: now,
      expiresAt,
      revoked: false,
    })

    const accessToken = jwt.sign(
      { sub: String(user.id), email: user.email, type: 'access' },
      config.jwtSecret,
      { expiresIn: ACCESS_TTL_SEC }
    )
    const refreshToken = jwt.sign(
      { sub: String(user.id), jti: tokenId, type: 'refresh' },
      config.jwtRefreshSecret,
      { expiresIn: REFRESH_TTL_SEC }
    )

    res.cookie(ACCESS_COOKIE_NAME, accessToken, cookieOptions(config, ACCESS_TTL_SEC))
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, cookieOptions(config, REFRESH_TTL_SEC))
  }

  function clearSessionCookies(res) {
    const sameSite = config.cookieSameSite || (config.isProd ? 'none' : 'lax')
    const secure = sameSite === 'none' ? true : config.isProd
    const opts = { path: '/', sameSite, secure, httpOnly: true }
    res.clearCookie(ACCESS_COOKIE_NAME, opts)
    res.clearCookie(REFRESH_COOKIE_NAME, opts)
  }

  router.get('/config', (_req, res) => {
    res.json({
      passwordAuthEnabled: true,
      googleLoginEnabled: Boolean(config.googleClientId),
      googleClientId: config.googleClientId || null,
      emailResetEnabled: Boolean(config.brevoApiKey && config.brevoSenderEmail),
    })
  })

  router.post('/register', async (req, res, next) => {
    try {
      const name = String(req.body?.name || '').trim()
      const email = normalizeEmail(req.body?.email)
      const password = String(req.body?.password || '')

      if (!name || name.length < 2) {
        throw new AppError(400, 'VALIDATION_ERROR', 'กรุณาระบุชื่อผู้ใช้อย่างน้อย 2 ตัวอักษร', {
          field: 'name',
        })
      }
      if (!EMAIL_RE.test(email)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'รูปแบบอีเมลไม่ถูกต้อง', {
          field: 'email',
        })
      }
      if (password.length < 6) {
        throw new AppError(400, 'VALIDATION_ERROR', 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร', {
          field: 'password',
        })
      }

      const existingId = await store.getIndex('usersByEmail', email)
      if (existingId) {
        throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'อีเมลนี้ถูกใช้งานแล้ว')
      }

      const passwordHash = await bcrypt.hash(password, 10)
      const now = new Date().toISOString()
      const user = {
        id: newId('usr'),
        name,
        email,
        passwordHash,
        provider: 'local',
        createdAt: now,
        updatedAt: now,
      }

      await store.set('users', user.id, user)
      await store.setIndex('usersByEmail', email, user.id)
      await issueSession(res, user)

      return res.status(201).json({ user: publicUser(user) })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/login', async (req, res, next) => {
    try {
      const email = normalizeEmail(req.body?.email)
      const password = String(req.body?.password || '')

      if (!email || !password) {
        throw new AppError(400, 'VALIDATION_ERROR', 'กรุณากรอกอีเมลและรหัสผ่าน')
      }

      const userId = await store.getIndex('usersByEmail', email)
      const user = userId ? await store.get('users', userId) : null
      if (!user || !user.passwordHash) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'อีเมลหรือรหัสผ่านไม่ถูกต้อง')
      }

      const valid = await bcrypt.compare(password, user.passwordHash)
      if (!valid) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'อีเมลหรือรหัสผ่านไม่ถูกต้อง')
      }

      await issueSession(res, user)
      return res.json({ user: publicUser(user) })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/google', async (req, res, next) => {
    try {
      if (!config.googleClientId) {
        throw new AppError(400, 'GOOGLE_AUTH_DISABLED', 'ยังไม่ได้เปิดใช้งานการเข้าสู่ระบบด้วย Google')
      }

      const credential = String(req.body?.credential || req.body?.idToken || '').trim()
      if (!credential) {
        throw new AppError(400, 'VALIDATION_ERROR', 'ไม่พบโทเค็นยืนยันตัวตนจาก Google')
      }

      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
      )
      if (!verifyRes.ok) {
        throw new AppError(401, 'INVALID_GOOGLE_TOKEN', 'โทเค็น Google ไม่ถูกต้องหรือหมดอายุ')
      }

      const info = await verifyRes.json()
      if (info.aud !== config.googleClientId) {
        throw new AppError(401, 'INVALID_GOOGLE_AUDIENCE', 'Google Client ID ไม่ตรงกับระบบ')
      }

      const email = normalizeEmail(info.email)
      if (!email || info.email_verified === 'false') {
        throw new AppError(401, 'GOOGLE_EMAIL_UNVERIFIED', 'อีเมล Google ยังไม่ได้รับการยืนยัน')
      }

      let userId = await store.getIndex('usersByEmail', email)
      let user = userId ? await store.get('users', userId) : null
      if (!user) {
        const now = new Date().toISOString()
        user = {
          id: newId('usr'),
          name: String(info.name || email.split('@')[0]).trim(),
          email,
          passwordHash: null,
          provider: 'google',
          createdAt: now,
          updatedAt: now,
        }
        await store.set('users', user.id, user)
        await store.setIndex('usersByEmail', email, user.id)
      }

      await issueSession(res, user)
      return res.json({ user: publicUser(user) })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/refresh', async (req, res, next) => {
    try {
      const token = req.cookies?.[REFRESH_COOKIE_NAME]
      if (!token) {
        clearSessionCookies(res)
        throw new AppError(401, 'REFRESH_TOKEN_MISSING', 'ไม่พบโทเค็นสำหรับต่ออายุเซสชัน')
      }

      let payload
      try {
        payload = jwt.verify(token, config.jwtRefreshSecret)
      } catch {
        clearSessionCookies(res)
        throw new AppError(401, 'REFRESH_TOKEN_INVALID', 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่')
      }

      const stored = await store.get('refreshTokens', payload.jti)
      if (!stored || stored.revoked || String(stored.ownerId) !== String(payload.sub)) {
        clearSessionCookies(res)
        throw new AppError(401, 'REFRESH_TOKEN_REVOKED', 'เซสชันถูกยกเลิกแล้ว กรุณาเข้าสู่ระบบใหม่')
      }

      const user = await store.get('users', payload.sub)
      if (!user) {
        clearSessionCookies(res)
        throw new AppError(401, 'UNAUTHORIZED', 'ไม่พบบัญชีผู้ใช้งาน')
      }

      const accessToken = jwt.sign(
        { sub: String(user.id), email: user.email, type: 'access' },
        config.jwtSecret,
        { expiresIn: ACCESS_TTL_SEC }
      )
      res.cookie(ACCESS_COOKIE_NAME, accessToken, cookieOptions(config, ACCESS_TTL_SEC))

      return res.json({ user: publicUser(user) })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/logout', async (req, res, next) => {
    try {
      const token = req.cookies?.[REFRESH_COOKIE_NAME]
      if (token) {
        try {
          const payload = jwt.verify(token, config.jwtRefreshSecret)
          const stored = await store.get('refreshTokens', payload.jti)
          if (stored) {
            await store.set('refreshTokens', payload.jti, { ...stored, revoked: true })
          }
        } catch {
          // Ignore expired/invalid refresh token during logout
        }
      }
      clearSessionCookies(res)
      return res.json({ ok: true })
    } catch (err) {
      return next(err)
    }
  })

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user })
  })

  router.post('/forgot-password', async (req, res, next) => {
    try {
      if (!config.brevoApiKey || !config.brevoSenderEmail) {
        throw new AppError(
          503,
          'EMAIL_RESET_UNAVAILABLE',
          'ยังไม่ได้ตั้งค่าผู้ส่งอีเมล Brevo (BREVO_SENDER_EMAIL)'
        )
      }

      const email = normalizeEmail(req.body?.email)
      if (!EMAIL_RE.test(email)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'รูปแบบอีเมลไม่ถูกต้อง')
      }

      const userId = await store.getIndex('usersByEmail', email)
      const user = userId ? await store.get('users', userId) : null
      if (user) {
        const rawCode = crypto.randomBytes(3).toString('hex').toUpperCase()
        const resetId = newId('rst')
        await store.set('passwordResets', resetId, {
          id: resetId,
          ownerId: String(user.id),
          email,
          codeHash: await bcrypt.hash(rawCode, 8),
          expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          used: false,
        })
        await store.setIndex('passwordResetByEmail', email, resetId)

        const mailRes = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'api-key': config.brevoApiKey,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            sender: { name: config.brevoSenderName, email: config.brevoSenderEmail },
            to: [{ email: user.email, name: user.name }],
            subject: 'รหัสยืนยันการตั้งรหัสผ่านใหม่ (AI Scheduling)',
            htmlContent: `<p>สวัสดีคุณ ${user.name}</p><p>รหัสยืนยันการตั้งรหัสผ่านใหม่ของคุณคือ: <strong>${rawCode}</strong> (หมดอายุใน 15 นาที)</p>`,
          }),
        })
        if (!mailRes.ok) {
          throw new AppError(502, 'EMAIL_DELIVERY_FAILED', 'ไม่สามารถส่งอีเมลรีเซ็ตรหัสผ่านได้')
        }
      }

      return res.json({
        ok: true,
        message: 'หากอีเมลนี้อยู่ในระบบ ระบบได้ส่งรหัสยืนยันไปยังอีเมลของคุณแล้ว',
      })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/reset-password', async (req, res, next) => {
    try {
      const email = normalizeEmail(req.body?.email)
      const code = String(req.body?.code || '').trim().toUpperCase()
      const newPassword = String(req.body?.newPassword || '')

      if (!EMAIL_RE.test(email) || !code || newPassword.length < 6) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'กรุณาระบุอีเมล รหัสยืนยัน และรหัสผ่านใหม่อย่างน้อย 6 ตัวอักษร'
        )
      }

      const resetId = await store.getIndex('passwordResetByEmail', email)
      const record = resetId ? await store.get('passwordResets', resetId) : null
      if (!record || record.used || Date.parse(record.expiresAt) < Date.now()) {
        throw new AppError(400, 'RESET_CODE_INVALID', 'รหัสยืนยันไม่ถูกต้องหรือหมดอายุแล้ว')
      }

      const matched = await bcrypt.compare(code, record.codeHash)
      if (!matched) {
        throw new AppError(400, 'RESET_CODE_INVALID', 'รหัสยืนยันไม่ถูกต้อง')
      }

      const user = await store.get('users', record.ownerId)
      if (!user) {
        throw new AppError(404, 'USER_NOT_FOUND', 'ไม่พบบัญชีผู้ใช้')
      }

      user.passwordHash = await bcrypt.hash(newPassword, 10)
      user.updatedAt = new Date().toISOString()
      await store.set('users', user.id, user)
      await store.set('passwordResets', record.id, { ...record, used: true })

      return res.json({ ok: true, message: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว' })
    } catch (err) {
      return next(err)
    }
  })

  return router
}
