import express from 'express'
import { AppError } from '../lib/errors.js'
import { newId } from '../lib/store.js'
import { normalizeRulesInput, ruleIdsToMap } from '../lib/rulesCatalog.js'
import { validateDatasetTables } from '../lib/datasetService.js'
import { computeScheduleAnalytics, validateScheduleRows } from '../lib/validator.js'
import { runPythonWorker } from '../lib/solverRunner.js'

function formatJob(job) {
  return {
    id: job.id,
    jobId: job.id,
    datasetId: job.datasetId,
    datasetVersion: job.datasetVersion,
    status: job.status,
    solverStatus: job.solverStatus || null,
    solver: job.solver || 'OR-Tools CP-SAT',
    seed: job.seed,
    rules: ruleIdsToMap(job.enabledRuleIds),
    enabledRuleIds: job.enabledRuleIds || [],
    enabledCodes: job.enabledCodes || [],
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

export function createSolveJobsRouter({ config, store, requireAuth }) {
  const router = express.Router()
  const activeRunners = new Map()

  router.use(requireAuth)

  router.post('/', async (req, res, next) => {
    try {
      const userId = String(req.user.id)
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

      // Verify dataset has no blocking schema/FK errors
      const dsCheck = validateDatasetTables(dataset.tables, dataset.decisions)
      if (dsCheck.blockingCount > 0) {
        throw new AppError(
          422,
          'DATASET_HAS_BLOCKING_ISSUES',
          `ชุดข้อมูลยังมีข้อผิดพลาดสำคัญ ${dsCheck.blockingCount} รายการ กรุณาแก้ไขก่อนจัดตาราง`,
          { blockingCount: dsCheck.blockingCount, issues: dsCheck.issues.filter((i) => i.severity === 'error').slice(0, 10) }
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

      const seed = Number.isInteger(Number(req.body?.seed)) ? Number(req.body.seed) : 1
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
        datasetId: dataset.id,
        datasetVersion: dataset.version,
        status: 'queued',
        solverStatus: null,
        solver: 'OR-Tools CP-SAT',
        seed,
        timeLimitSec,
        workers,
        enabledRuleIds,
        enabledCodes,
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

      // Snapshot tables & decisions so dataset mutations or deletions won't affect this job/schedule
      const datasetSnapshot = {
        datasetId: dataset.id,
        datasetName: dataset.name,
        datasetVersion: dataset.version,
        tables: structuredClone(dataset.tables),
        decisions: structuredClone(dataset.decisions || { advisorMap: {}, shared: {} }),
      }

      // Execute worker asynchronously
      setImmediate(async () => {
        const current = await store.get('solveJobs', jobId)
        if (!current || current.status === 'cancelled') return

        current.status = 'running'
        current.startedAt = new Date().toISOString()
        current.updatedAt = current.startedAt
        await store.set('solveJobs', jobId, current)

        const runner = runPythonWorker({
          config,
          scriptName: 'solve.py',
          payload: {
            tables: datasetSnapshot.tables,
            decisions: datasetSnapshot.decisions,
            rules: rulesMap,
            options: {
              seed,
              timeLimitSec,
              workers,
            },
          },
          timeoutMs: (timeLimitSec + 15) * 1000,
        })
        activeRunners.set(jobId, runner)

        try {
          const { result } = await runner.promise
          activeRunners.delete(jobId)

          const latest = await store.get('solveJobs', jobId)
          if (!latest || latest.status === 'cancelled') return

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
              solver: result.solver || 'OR-Tools CP-SAT',
              strategy: result.strategy || 'block-packed-soft',
              solverStatus: result.status,
              elapsedMs: result.elapsedMs,
              enabledRuleIds,
              enabledCodes,
              events: result.events || [],
              rows: result.rows || [],
              notices: result.notices || [],
              softMetrics: result.softMetrics || null,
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
        } catch (err) {
          activeRunners.delete(jobId)
          const latest = await store.get('solveJobs', jobId)
          if (!latest) return
          if (err?.cancelled || latest.status === 'cancelled') {
            latest.status = 'cancelled'
            latest.finishedAt = new Date().toISOString()
            latest.updatedAt = latest.finishedAt
            await store.set('solveJobs', jobId, latest)
            return
          }

          latest.status = 'failed'
          latest.solverStatus = 'WORKER_ERROR'
          latest.finishedAt = new Date().toISOString()
          latest.updatedAt = latest.finishedAt
          latest.error = {
            code: 'WORKER_EXECUTION_ERROR',
            message: 'เกิดข้อผิดพลาดในการรันตัวจัดตาราง Python worker',
            details: err.message,
          }
          await store.set('solveJobs', jobId, latest)
        }
      })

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

        const runner = activeRunners.get(job.id)
        if (runner) {
          runner.cancel()
          activeRunners.delete(job.id)
        }
      }

      return res.json(formatJob(job))
    } catch (err) {
      return next(err)
    }
  })

  return router
}
