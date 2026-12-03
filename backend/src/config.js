import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendRoot = path.resolve(__dirname, '..')

export function getConfig() {
  const port = Number(process.env.PORT || 3000)
  const nodeEnv = process.env.NODE_ENV || 'development'
  const isProd = nodeEnv === 'production'
  const rawOrigins = process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || 'http://localhost:5173'
  const allowedOrigins = rawOrigins
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
  const appOrigin = allowedOrigins[0] || 'http://localhost:5173'
  const cookieSameSite = (process.env.COOKIE_SAMESITE || (isProd ? 'none' : 'lax')).toLowerCase()
  const dbAdapter = (process.env.DB_ADAPTER || 'firebase').toLowerCase()

  const firebaseDatabaseUrl = process.env.FIREBASE_DATABASE_URL || ''
  const rawKeyPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || './serviceKeyFirebase.json'
  const firebaseServiceAccountPath = path.isAbsolute(rawKeyPath)
    ? rawKeyPath
    : path.resolve(backendRoot, rawKeyPath)
  const firebaseServiceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || ''

  const googleClientId = (process.env.GOOGLE_CLIENT_ID || '').trim()
  const brevoApiKey = (process.env.BREVO_API_KEY || '').trim()
  const brevoSenderEmail = (process.env.BREVO_SENDER_EMAIL || '').trim()
  const brevoSenderName = (process.env.BREVO_SENDER_NAME || 'AI Scheduling').trim()

  const rawPythonBin = process.env.PYTHON_BIN || './.venv/Scripts/python.exe'
  const pythonBin = path.isAbsolute(rawPythonBin)
    ? rawPythonBin
    : path.resolve(backendRoot, rawPythonBin)

  return {
    backendRoot,
    frontendDist: process.env.FRONTEND_DIST || '',
    port,
    nodeEnv,
    isProd,
    appOrigin,
    allowedOrigins,
    cookieSameSite,
    dbAdapter,
    firebaseDatabaseUrl,
    firebaseServiceAccountPath,
    firebaseServiceAccountJson,
    jwtSecret: process.env.JWT_SECRET || 'dev-insecure-jwt-secret',
    jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-insecure-refresh-secret',
    googleClientId,
    brevoApiKey,
    brevoSenderEmail,
    brevoSenderName,
    pythonBin,
    solverTimeLimitSec: Number(process.env.SOLVER_TIME_LIMIT_SEC || (isProd ? 180 : 60)),
    solverWorkers: Number(process.env.SOLVER_WORKERS || (isProd ? 1 : 4)),
    maxConcurrentSolves: Math.max(1, Number(process.env.MAX_CONCURRENT_SOLVES || 1)),
  }
}
