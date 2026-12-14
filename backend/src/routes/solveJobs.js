import crypto from 'node:crypto'
import express from 'express'
import { AppError } from '../lib/errors.js'
import { newId } from '../lib/store.js'
import { normalizeRulesInput, ruleIdsToMap } from '../lib/rulesCatalog.js'
import { normalizeCustomConstraintsList } from '../lib/customConstraints.js'
import { validateDatasetTables } from '../lib/datasetService.js'
import { computeScheduleAnalytics, validateScheduleRows } from '../lib/validator.js'
import { runPythonWorker } from '../lib/solverRunner.js'

export const SEED_MIN = 0
export const SEED_MAX = 2147483647
export const DEFAULT_SEED = 1

function parseSeedInput(rawSeed, rawSeedMode) {
  const modeStr = String(rawSeedMode ?? '').trim().toLowerCase()
  const seedStr = rawSeed === undefined || rawSeed === null ? '' : String(rawSeed).trim()

  if (modeStr === 'random' || seedStr.toLowerCase() === 'random') {
    return {
      seed: crypto.randomInt(1, SEED_MAX + 1),
      seedMode: 'random',
    }
  }

  if (seedStr === '') {
    return { seed: DEFAULT_SEED, seedMode: 'fixed' }
  }

  if (!/^-?\d+$/.test(seedStr)) {
    throw new AppError(
      400,
      'INVALID_SEED',
      `ค่า seed ต้องเป็นจำนวนเต็มตั้งแต่ ${SEED_MIN} ถึง ${SEED_MAX} หรือ "random"`,
      { minSeed: SEED_MIN, maxSeed: SEED_MAX, received: rawSeed }
    )
  }

  const parsed = Number(seedStr)
  if (!Number.isSafeInteger(parsed) || parsed < SEED_MIN || parsed > SEED_MAX) {
    throw new AppError(
      400,
      'INVALID_SEED',
      `ค่า seed ต้องอยู่ระหว่าง ${SEED_MIN} ถึง ${SEED_MAX}`,
      { minSeed: SEED_MIN, maxSeed: SEED_MAX, received: rawSeed }
    )
  }

  return { seed: parsed, seedMode: 'fixed' }
}

export function createSolveJobsRouter({ config, store, requireAuth }) {
  const router = express.Router()
  const maxConcurrent = Math.max(1, Number(config.maxConcurrentSolves || 1))
  const pendingQueue = []
  const runningJobs = new Map() // jobId -> { runner, startedAt }

  function getQueuePosition(jobId) {
    if (runningJobs.has(jobId)) return 0
    const idx = pendingQueue.findIndex((item) => item.jobId === jobId)
    return idx === -1 ? null : idx + 1
  }

  function formatJob(job) {
    return {
      id: job.id,
      jobId: job.id,
      requestId: job.requestId || null,
      datasetId: job.datasetId,
      datasetVersion: job.datasetVersion,
      status: job.status,
      queuePosition:
        job.status === 'queued' || job.status === 'running' ? getQueuePosition(job.id) : null,
      queueLength: pendingQueue.length,
      runningCount: runningJobs.size,
      maxConcurrentSolves: maxConcurrent,
      solverStatus: job.solverStatus || null,
      solver: job.solver || 'OR-Tools CP-SAT',
      seed: job.seed,
      seedMode: job.seedMode || 'fixed',
      rules: ruleIdsToMap(job.enabledRuleIds),
      enabledRuleIds: job.enabledRuleIds || [],
      enabledCodes: job.enabledCodes || [],
      customConstraints: job.customConstraints || [],
      scheduleId: job.scheduleId || null,
      elapsedMs: job.elapsedMs ?? null,
      validationValid: job.validationValid ?? null,
      totalViolations: job.totalViolations ?? null,
      diagnosis: job.diagnosis || [],
      error: job.error || null,
      createdAt: job.createdAt,
      startedAt: job.startedAt || null,
      finishedAt: job.finishedAt || null,
    }
  }

  function logJob(event, meta) {
    if (process.env.NODE_ENV === 'test' || process.env.SILENT_HTTP_LOGS === '1') return
    console.log(`[solve-job] ${event}`, JSON.stringify(meta))
  }

  function drainQueue() {
    while (runningJobs.size < maxConcurrent && pendingQueue.length > 0) {
      const entry = pendingQueue.shift()
      // Reserve concurrency slot synchronously before async execution begins
      runningJobs.set(entry.jobId, { runner: null, startedAt: Date.now() })
      executeQueuedJob(entry)
    }
  }

  async function executeQueuedJob(entry) {
    const {
      jobId,
      userId,
      requestId,
      datasetSnapshot,
      rulesMap,
      enabledRuleIds,
      enabledCodes,
      customConstraints,
      seed,
      seedMode,
      timeLimitSec,
      workers,
    } = entry

    try {
      const current = await store.get('solveJobs', jobId)
      if (!current || current.status === 'cancelled') {
        return
      }

      current.status = 'running'
      current.startedAt = new Date().toISOString()
      current.updatedAt = current.startedAt
      await store.set('solveJobs', jobId, current)
      logJob('started', { jobId, requestId, datasetId: current.datasetId, rules: enabledCodes, seed })

      const runner = runPythonWorker({
        config,
        scriptName: 'solve.py',
        payload: {
          tables: datasetSnapshot.tables,
          decisions: datasetSnapshot.decisions,
          rules: rulesMap,
          customConstraints: customConstraints || [],
          options: {
            seed,
            timeLimitSec,
            workers,
          },
        },
        timeoutMs: (timeLimitSec + 15) * 1000,
      })

      const slot = runningJobs.get(jobId)
      if (slot) slot.runner = runner

      const { result, stderr } = await runner.promise

      const latest = await store.get('solveJobs', jobId)
      if (!latest || latest.status === 'cancelled') {
        return
      }

      const finishedAt = new Date().toISOString()
      latest.solverStatus = result.status
      latest.elapsedMs = result.elapsedMs
      latest.diagnosis = result.diagnosis || []
      latest.finishedAt = finishedAt
      latest.updatedAt = finishedAt

      if (result.status === 'OPTIMAL' || result.status === 'FEASIBLE') {
        const validation = validateScheduleRows({
          tables: datasetSnapshot.tables,
          decisions: datasetSnapshot.decisions,
          rulesMap,
          customConstraints: customConstraints || [],
          rows: result.rows || [],
        })
        const analytics = computeScheduleAnalytics({
          tables: datasetSnapshot.tables,
          rows: result.rows || [],
        })

        const scheduleId = newId('sch')
        const schedule = {
          id: scheduleId,
          ownerId: userId,
          name: `${datasetSnapshot.datasetName} (${enabledCodes.length ? enabledCodes.join('+') : 'Baseline'})`,
          saved: false,
          jobId,
          datasetId: datasetSnapshot.datasetId,
          datasetName: datasetSnapshot.datasetName,
          datasetVersion: datasetSnapshot.datasetVersion,
          seed,
          seedMode: seedMode || 'fixed',
          solver: result.solver || 'OR-Tools CP-SAT',
          strategy: result.strategy || 'block-packed-soft',
          solverStatus: result.status,
          elapsedMs: result.elapsedMs,
          enabledRuleIds,
          enabledCodes,
          customConstraints: customConstraints || [],
          events: result.events || [],
          rows: result.rows || [],
          notices: result.notices || [],
          softMetrics: result.softMetrics || null,
          editHistory: [],
          validation,
          analytics,
          datasetSnapshot,
          createdAt: finishedAt,
          updatedAt: finishedAt,
        }

        await store.set('schedules', scheduleId, schedule)

        latest.status = 'succeeded'
        latest.scheduleId = scheduleId
        latest.validationValid = validation.valid
        latest.totalViolations = validation.totalViolations
      } else {
        const primary = result.diagnosis?.[0] || null
        latest.status = 'failed'
        latest.error = {
          code: primary?.code || `SOLVER_${result.status || 'FAILED'}`,
          message:
            primary?.problem ||
            primary?.message ||
            'ไม่สามารถจัดตารางได้ตามเงื่อนไขที่กำหนด',
          where: primary?.where || null,
          howToFix: primary?.howToFix || null,
        }
      }

      await store.set('solveJobs', jobId, latest)
      logJob('finished', {
        jobId,
        requestId,
        status: latest.status,
        solverStatus: latest.solverStatus,
        elapsedMs: latest.elapsedMs,
        scheduleId: latest.scheduleId,
        ...(stderr ? { stderr: stderr.slice(0, 300) } : {}),
      })
    } catch (err) {
      const latest = await store.get('solveJobs', jobId)
      if (!latest) return
      if (err?.cancelled || latest.status === 'cancelled') {
        latest.status = 'cancelled'
        latest.finishedAt = new Date().toISOString()
        latest.updatedAt = latest.finishedAt
        await store.set('solveJobs', jobId, latest)
        logJob('cancelled', { jobId, requestId })
        return
      }

      latest.status = 'failed'
      latest.solverStatus = 'WORKER_ERROR'
      latest.finishedAt = new Date().toISOString()
      latest.updatedAt = latest.finishedAt
      latest.error = {
        code: 'WORKER_EXECUTION_ERROR',
        message: 'เกิดข้อผิดพลาดในการรันตัวจัดตาราง Python worker',
        where: { component: 'worker/solve.py' },
        howToFix: 'ตรวจสอบ PYTHON_BIN, การติดตั้ง OR-Tools และ log ของเซิร์ฟเวอร์แล้วลองใหม่',
        details: err.message,
      }
      await store.set('solveJobs', jobId, latest)
      logJob('error', { jobId, requestId, error: err.message })
    } finally {
      runningJobs.delete(jobId)
      drainQueue()
    }
  }

  router.use(requireAuth)

  // Queue inspection endpoint (useful for status banners)
  router.get('/queue/status', (_req, res) => {
    res.json({
      runningCount: runningJobs.size,
      queuedCount: pendingQueue.length,
      maxConcurrentSolves: maxConcurrent,
    })
  })

  router.post('/', async (req, res, next) => {
    try {
      const userId = String(req.user.id)
      const requestId = req.requestId || null
      const idempotencyKey = String(req.get('Idempotency-Key') || '').trim()

      if (idempotencyKey) {
        const existingJobId = await store.getIndex('solveIdempotency', `${userId}::${idempotencyKey}`)
        if (existingJobId) {
          const existingJob = await store.get('solveJobs', existingJobId)
          if (existingJob && String(existingJob.ownerId) === userId) {
            return res.status(202).json(formatJob(existingJob))
          }
        }
      }

      const datasetId = String(req.body?.datasetId || '').trim()
      if (!datasetId) {
        throw new AppError(400, 'VALIDATION_ERROR', 'กรุณาระบุ datasetId')
      }

      const dataset = await store.get('datasets', datasetId)
      if (!dataset || dataset.deleted) {
        throw new AppError(404, 'DATASET_NOT_FOUND', 'ไม่พบชุดข้อมูลที่ระบุ')
      }
      if (String(dataset.ownerId) !== userId) {
        throw new AppError(403, 'FORBIDDEN', 'คุณไม่มีสิทธิ์ใช้งานชุดข้อมูลนี้')
      }

      if (req.body?.datasetVersion !== undefined && req.body?.datasetVersion !== null) {
        const reqVer = Number(req.body.datasetVersion)
        if (!Number.isInteger(reqVer) || reqVer !== dataset.version) {
          throw new AppError(
            409,
            'VERSION_CONFLICT',
            `ชุดข้อมูลมีการอัปเดตเป็นเวอร์ชัน ${dataset.version} แล้ว กรุณาโหลดข้อมูลล่าสุดก่อนจัดตาราง`,
            { currentVersion: dataset.version, requestedVersion: reqVer }
          )
        }
      }

      const dsCheck = validateDatasetTables(dataset.tables, dataset.decisions)
      if (dsCheck.blockingCount > 0) {
        throw new AppError(
          422,
          'DATASET_HAS_BLOCKING_ISSUES',
          `ชุดข้อมูลยังมีข้อผิดพลาดสำคัญ ${dsCheck.blockingCount} รายการ กรุณาแก้ไขก่อนจัดตาราง`,
          {
            blockingCount: dsCheck.blockingCount,
            issues: dsCheck.issues.filter((i) => i.severity === 'error').slice(0, 10),
          }
        )
      }

      const { rulesMap, enabledRuleIds, enabledCodes, unknown } = normalizeRulesInput(req.body?.rules)
      if (unknown.length > 0) {
        throw new AppError(
          400,
          'UNKNOWN_RULE',
          `พบรหัสเงื่อนไขที่ไม่รู้จัก: ${unknown.join(', ')}`,
          { unknown }
        )
      }

      const customConstraints =
        req.body?.customConstraints !== undefined
          ? normalizeCustomConstraintsList(req.body.customConstraints, { tables: dataset.tables })
          : structuredClone(dataset.customConstraints || [])

      const { seed, seedMode } = parseSeedInput(req.body?.seed, req.body?.seedMode)
      const timeLimitSec = Math.min(
        300,
        Math.max(1, Number(req.body?.timeLimitSec || config.solverTimeLimitSec))
      )
      const workers = Math.min(16, Math.max(1, Number(req.body?.workers || config.solverWorkers)))

      const now = new Date().toISOString()
      const jobId = newId('job')

      const job = {
        id: jobId,
        ownerId: userId,
        requestId,
        datasetId: dataset.id,
        datasetVersion: dataset.version,
        status: 'queued',
        solverStatus: null,
        solver: 'OR-Tools CP-SAT',
        seed,
        seedMode,
        timeLimitSec,
        workers,
        enabledRuleIds,
        enabledCodes,
        customConstraints,
        scheduleId: null,
        elapsedMs: null,
        validationValid: null,
        totalViolations: null,
        diagnosis: [],
        error: null,
        createdAt: now,
        startedAt: null,
        finishedAt: null,
        updatedAt: now,
      }

      await store.set('solveJobs', jobId, job)
      if (idempotencyKey) {
        await store.setIndex('solveIdempotency', `${userId}::${idempotencyKey}`, jobId)
      }

      const datasetSnapshot = {
        datasetId: dataset.id,
        datasetName: dataset.name,
        datasetVersion: dataset.version,
        tables: structuredClone(dataset.tables),
        decisions: structuredClone(dataset.decisions || { advisorMap: {}, shared: {} }),
      }

      pendingQueue.push({
        jobId,
        userId,
        requestId,
        datasetSnapshot,
        rulesMap,
        enabledRuleIds,
        enabledCodes,
        customConstraints,
        seed,
        seedMode,
        timeLimitSec,
        workers,
      })

      logJob('enqueued', {
        jobId,
        requestId,
        queueLength: pendingQueue.length,
        runningCount: runningJobs.size,
      })

      // Trigger queue drain on next tick so 202 returns immediately with accurate queue state
      setImmediate(() => drainQueue())

      return res.status(202).json(formatJob(job))
    } catch (err) {
      return next(err)
    }
  })

  router.get('/:id', async (req, res, next) => {
    try {
      const job = await store.get('solveJobs', req.params.id)
      if (!job) {
        throw new AppError(404, 'JOB_NOT_FOUND', 'ไม่พบงานจัดตารางที่ระบุ')
      }
      if (String(job.ownerId) !== String(req.user.id)) {
        throw new AppError(403, 'FORBIDDEN', 'คุณไม่มีสิทธิ์เข้าถึงงานจัดตารางนี้')
      }

      // Recover orphaned jobs left behind by a server restart (e.g., Render redeploy/sleep)
      if (
        (job.status === 'queued' || job.status === 'running') &&
        !runningJobs.has(job.id) &&
        !pendingQueue.some((item) => item.jobId === job.id)
      ) {
        const now = new Date().toISOString()
        const diag = {
          code: 'SERVER_RESTARTED',
          message: 'เซิร์ฟเวอร์ถูกรีสตาร์ตระหว่างกำลังจัดตาราง งานนี้จึงถูกหยุดลง',
          problem: 'เซิร์ฟเวอร์ถูกรีสตาร์ตระหว่างกำลังจัดตาราง งานนี้จึงถูกหยุดลง',
          where: { component: 'backend-worker-queue', jobId: job.id },
          howToFix: 'กรุณากดสั่งจัดตารางใหม่อีกครั้ง',
        }
        job.status = 'failed'
        job.solverStatus = 'SERVER_RESTARTED'
        job.finishedAt = now
        job.updatedAt = now
        job.diagnosis = [diag]
        job.error = {
          code: diag.code,
          message: diag.problem,
          where: diag.where,
          howToFix: diag.howToFix,
        }
        await store.set('solveJobs', job.id, job)
      }

      return res.json(formatJob(job))
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/cancel', async (req, res, next) => {
    try {
      const job = await store.get('solveJobs', req.params.id)
      if (!job) {
        throw new AppError(404, 'JOB_NOT_FOUND', 'ไม่พบงานจัดตารางที่ระบุ')
      }
      if (String(job.ownerId) !== String(req.user.id)) {
        throw new AppError(403, 'FORBIDDEN', 'คุณไม่มีสิทธิ์ยกเลิกงานจัดตารางนี้')
      }

      if (job.status === 'queued' || job.status === 'running') {
        job.status = 'cancelled'
        job.finishedAt = new Date().toISOString()
        job.updatedAt = job.finishedAt
        await store.set('solveJobs', job.id, job)

        // Remove if still waiting in pendingQueue
        const qIdx = pendingQueue.findIndex((item) => item.jobId === job.id)
        if (qIdx !== -1) {
          pendingQueue.splice(qIdx, 1)
          logJob('cancelled_from_queue', { jobId: job.id, requestId: job.requestId })
        }

        // Kill running worker if active
        const active = runningJobs.get(job.id)
        if (active?.runner) {
          active.runner.cancel()
        }
      }

      return res.json(formatJob(job))
    } catch (err) {
      return next(err)
    }
  })

  return router
}
