import { AppError } from '../lib/errors.js'

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export function createOriginMiddleware(config) {
  const allowedOrigins = new Set(
    Array.isArray(config.allowedOrigins) && config.allowedOrigins.length > 0
      ? config.allowedOrigins
      : [config.appOrigin]
  )

  return function originMiddleware(req, res, next) {
    const origin = req.get('origin')

    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Access-Control-Allow-Credentials', 'true')
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key, X-Request-Id')
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, X-Schedule-Valid')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    }

    if (req.method === 'OPTIONS') {
      return res.status(204).end()
    }

    if (MUTATION_METHODS.has(req.method) && origin && !allowedOrigins.has(origin)) {
      return next(
        new AppError(
          403,
          'ORIGIN_NOT_ALLOWED',
          'ต้นทางคำขอ (Origin) ไม่ได้รับอนุญาต',
          { origin, expected: config.appOrigin }
        )
      )
    }

    return next()
  }
}
