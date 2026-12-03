import jwt from 'jsonwebtoken'
import { AppError } from '../lib/errors.js'

export const ACCESS_COOKIE_NAME = 'ai_sched_access'
export const REFRESH_COOKIE_NAME = 'ai_sched_refresh'

export function publicUser(user) {
  return {
    id: String(user.id),
    name: user.name,
    email: user.email,
    provider: user.provider || 'local',
    createdAt: user.createdAt,
  }
}

export function createRequireAuth({ config, store }) {
  return async function requireAuth(req, _res, next) {
    try {
      const token = req.cookies?.[ACCESS_COOKIE_NAME]
      if (!token) {
        return next(
          new AppError(401, 'UNAUTHORIZED', 'กรุณาเข้าสู่ระบบก่อนใช้งาน (Session not found)')
        )
      }

      let payload
      try {
        payload = jwt.verify(token, config.jwtSecret)
      } catch (err) {
        const code = err?.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'UNAUTHORIZED'
        return next(
          new AppError(401, code, 'เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่')
        )
      }

      const user = await store.get('users', payload.sub)
      if (!user) {
        return next(
          new AppError(401, 'UNAUTHORIZED', 'ไม่พบบัญชีผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่')
        )
      }

      req.user = publicUser(user)
      return next()
    } catch (err) {
      return next(err)
    }
  }
}
