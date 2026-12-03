export class AppError extends Error {
  constructor(status, code, message, details = null) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export function errorHandler(err, req, res, _next) {
  const requestId = req?.requestId || null

  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(requestId ? { requestId } : {}),
        ...(err.details != null ? { details: err.details } : {}),
      },
    })
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง กรุณาตรวจสอบคำขออีกครั้ง',
        ...(requestId ? { requestId } : {}),
      },
    })
  }

  console.error(`[server error] requestId=${requestId || '-'}`, err)
  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์ กรุณาลองใหม่อีกครั้ง',
      ...(requestId ? { requestId } : {}),
    },
  })
}
