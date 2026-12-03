import express from 'express'
import cookieParser from 'cookie-parser'
import path from 'node:path'
import { getConfig } from './config.js'
import { initFirebase } from './lib/firebase.js'
import { createStore } from './lib/store.js'
import { AppError, errorHandler } from './lib/errors.js'
import { createOriginMiddleware } from './middleware/originCheck.js'
import { requestIdMiddleware } from './middleware/requestId.js'
import { createRequireAuth } from './middleware/auth.js'
import { createAuthRouter } from './routes/auth.js'
import { createRulesRouter } from './routes/rules.js'
import { createDatasetsRouter } from './routes/datasets.js'
import { createSolveJobsRouter } from './routes/solveJobs.js'
import { createSchedulesRouter } from './routes/schedules.js'

export function createApp(overrides = {}) {
  const config = { ...getConfig(), ...overrides }
  const firebaseState = initFirebase(config)
  const store = overrides.store || createStore(config, firebaseState)
  const requireAuth = createRequireAuth({ config, store })

  const app = express()
  if (config.isProd) {
    app.set('trust proxy', 1)
  }
  app.locals.config = config
  app.locals.firebase = firebaseState
  app.locals.store = store

  app.use(requestIdMiddleware)
  app.use((_req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
    next()
  })
  app.use(createOriginMiddleware(config))
  app.use(express.json({ limit: '15mb' }))
  app.use(cookieParser())

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      adapter: store.adapter,
      firebaseReady: firebaseState.enabled,
      timestamp: new Date().toISOString(),
    })
  })

  app.use('/api/auth', createAuthRouter({ config, store, requireAuth }))
  app.use('/api/rules', createRulesRouter())
  app.use('/api/datasets', createDatasetsRouter({ store, requireAuth }))
  app.use('/api/solve-jobs', createSolveJobsRouter({ config, store, requireAuth }))
  app.use('/api/schedules', createSchedulesRouter({ config, store, requireAuth }))

  app.use('/api', (req, _res, next) => {
    next(
      new AppError(
        404,
        'NOT_FOUND',
        `ไม่พบเส้นทาง API: ${req.method} ${req.originalUrl}`
      )
    )
  })

  if (config.frontendDist) {
    app.use(express.static(config.frontendDist))
    app.get('/{*page}', (req, res, next) => {
      if (!req.accepts('html') || path.extname(req.path)) return next()
      return res.sendFile('index.html', { root: config.frontendDist })
    })
  }

  app.use(errorHandler)

  return app
}
