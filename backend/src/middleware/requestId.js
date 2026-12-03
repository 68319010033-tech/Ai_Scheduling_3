import crypto from 'node:crypto'

export function requestIdMiddleware(req, res, next) {
  const incoming = String(req.get('X-Request-Id') || '').trim()
  const requestId =
    incoming && incoming.length <= 64 && /^[a-zA-Z0-9._-]+$/.test(incoming)
      ? incoming
      : `req_${crypto.randomBytes(6).toString('hex')}`

  req.requestId = requestId
  res.setHeader('X-Request-Id', requestId)

  const started = Date.now()
  res.on('finish', () => {
    if (process.env.NODE_ENV === 'test' || process.env.SILENT_HTTP_LOGS === '1') return
    const ms = Date.now() - started
    console.log(
      `[http] ${req.method} ${req.originalUrl} status=${res.statusCode} ms=${ms} requestId=${requestId}`
    )
  })

  return next()
}
