import express from 'express'
import { AppError } from '../lib/errors.js'
import { normalizeRulesInput, ruleIdsToMap } from '../lib/rulesCatalog.js'
import { rowsToCsv } from '../lib/datasetService.js'
import { computeScheduleAnalytics, validateScheduleRows } from '../lib/validator.js'
import { applyScheduleEdit, findAvailableSlots } from '../lib/scheduleEditor.js'
import { renderScheduleHtml } from '../lib/htmlExporter.js'
import { runPythonWorker } from '../lib/solverRunner.js'

const OUTPUT_CSV_COLUMNS = ['group_id', 'timeslot_id', 'subject_id', 'teacher_id', 'room_id']
const MAX_EDIT_HISTORY = 10

function assertOwner(schedule, userId) {
  if (!schedule) {
    throw new AppError(404, 'SCHEDULE_NOT_FOUND', 'ไม่พบตารางเรียนที่ระบุ')
  }
  if (String(schedule.ownerId) !== String(userId)) {
    throw new AppError(403, 'FORBIDDEN', 'คุณไม่มีสิทธิ์เข้าถึงตารางเรียนนี้')
  }
}

function summarizeSchedule(s) {
  return {
    id: s.id,
    scheduleId: s.id,
    name: s.name,
    saved: Boolean(s.saved),
    jobId: s.jobId || null,
    datasetId: s.datasetId,
    datasetName: s.datasetName,
    datasetVersion: s.datasetVersion,
    seed: s.seed,
    solver: s.solver,
    strategy: s.strategy || 'block-packed-soft',
    solverStatus: s.solverStatus,
    elapsedMs: s.elapsedMs,
    rules: ruleIdsToMap(s.enabledRuleIds),
    enabledRuleIds: s.enabledRuleIds || [],
    enabledCodes: s.enabledCodes || [],
    valid: Boolean(s.validation?.valid),
    totalViolations: s.validation?.totalViolations ?? 0,
    totalPeriods: s.rows?.length ?? 0,
    canUndo: Array.isArray(s.editHistory) && s.editHistory.length > 0,
    undoDepth: Array.isArray(s.editHistory) ? s.editHistory.length : 0,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  }
}

function enrichScheduleDetail(s) {
  const tables = s.datasetSnapshot?.tables || {}
  const teacherMap = new Map(
    (tables.teacher?.rows || []).map((t) => [String(t.teacher_id || '').trim(), t])
  )
  const roomMap = new Map(
    (tables.room?.rows || []).map((r) => [String(r.room_id || '').trim(), r])
  )
  const groupMap = new Map(
    (tables.student_group?.rows || []).map((g) => [String(g.group_id || '').trim(), g])
  )
  const subjectMap = new Map(
    (tables.subject?.rows || []).map((sb) => [String(sb.subject_id || '').trim(), sb])
  )
  const slotMap = new Map(
    (tables.timeslot?.rows || []).map((ts) => [String(ts.timeslot_id || '').trim(), ts])
  )

  const enrichedRows = (s.rows || []).map((r) => {
    const t = teacherMap.get(String(r.teacher_id))
    const rm = roomMap.get(String(r.room_id))
    const g = groupMap.get(String(r.group_id))
    const sb = subjectMap.get(String(r.subject_id))
    const ts = slotMap.get(String(r.timeslot_id))
    return {
      group_id: String(r.group_id),
      timeslot_id: String(r.timeslot_id),
      subject_id: String(r.subject_id),
      teacher_id: String(r.teacher_id),
      room_id: String(r.room_id),
      event_id: r.event_id || null,
      day: ts?.day || r.day || '',
      period: Number(ts?.period ?? r.period ?? 0),
      start: ts?.start || '',
      end: ts?.end || '',
      group_name: g?.group_name || '',
      subject_name: sb?.subject_name || '',
      teacher_name: t?.teacher_name || '',
      teacher_role: t?.role || '',
      room_name: rm?.room_name || '',
      room_type: rm?.room_type || '',
    }
  })

  return {
    ...summarizeSchedule(s),
    events: s.events || [],
    rows: enrichedRows,
    notices: s.notices || [],
    softMetrics: s.softMetrics || null,
    validation: s.validation,
    analytics: s.analytics,
    lookups: {
      teachers: tables.teacher?.rows || [],
      rooms: tables.room?.rows || [],
      groups: tables.student_group?.rows || [],
      subjects: tables.subject?.rows || [],
      timeslots: tables.timeslot?.rows || [],
    },
  }
}

export function createSchedulesRouter({ config, store, requireAuth }) {
  const router = express.Router()

  router.use(requireAuth)

  router.get('/', async (req, res, next) => {
    try {
      const items = await store.list(
        'schedules',
        (s) => String(s.ownerId) === String(req.user.id)
      )
      items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      return res.json({
        schedules: items.map(summarizeSchedule),
      })
    } catch (err) {
      return next(err)
    }
  })

  router.get('/:id', async (req, res, next) => {
    try {
      const schedule = await store.get('schedules', req.params.id)
      assertOwner(schedule, req.user.id)
      return res.json(enrichScheduleDetail(schedule))
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/validate', async (req, res, next) => {
    try {
      const schedule = await store.get('schedules', req.params.id)
      assertOwner(schedule, req.user.id)

      let rulesMap = ruleIdsToMap(schedule.enabledRuleIds)
      let usingCustomRules = false

      if (req.body?.rules) {
        const parsed = normalizeRulesInput(req.body.rules)
        if (parsed.unknown.length > 0) {
          throw new AppError(400, 'UNKNOWN_RULE', `พบรหัสเงื่อนไขที่ไม่รู้จัก: ${parsed.unknown.join(', ')}`)
        }
        rulesMap = parsed.rulesMap
        usingCustomRules = true
      }

      const validation = validateScheduleRows({
        tables: schedule.datasetSnapshot?.tables,
        decisions: schedule.datasetSnapshot?.decisions,
        rulesMap,
        rows: schedule.rows || [],
      })

      if (!usingCustomRules) {
        schedule.validation = validation
        schedule.updatedAt = new Date().toISOString()
        await store.set('schedules', schedule.id, schedule)
      }

      return res.json({
        scheduleId: schedule.id,
        rulesChecked: rulesMap,
        ...validation,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/save', async (req, res, next) => {
    try {
      const schedule = await store.get('schedules', req.params.id)
      assertOwner(schedule, req.user.id)

      const name = String(req.body?.name || '').trim()
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', 'กรุณาระบุชื่อสำหรับบันทึกตารางเรียน')
      }

      schedule.name = name
      schedule.saved = true
      schedule.updatedAt = new Date().toISOString()
      await store.set('schedules', schedule.id, schedule)

      return res.json(summarizeSchedule(schedule))
    } catch (err) {
      return next(err)
    }
  })

  router.delete('/:id', async (req, res, next) => {
    try {
      const schedule = await store.get('schedules', req.params.id)
      assertOwner(schedule, req.user.id)
      await store.delete('schedules', schedule.id)
      return res.json({ ok: true, scheduleId: schedule.id })
    } catch (err) {
      return next(err)
    }
  })

  router.get('/:id/export', async (req, res, next) => {
    try {
      const schedule = await store.get('schedules', req.params.id)
      assertOwner(schedule, req.user.id)

      const format = String(req.query.format || 'csv').trim().toLowerCase()
      const rulesMap = ruleIdsToMap(schedule.enabledRuleIds)

      // Always run independent validation before export
      const validation = validateScheduleRows({
        tables: schedule.datasetSnapshot?.tables,
        decisions: schedule.datasetSnapshot?.decisions,
        rulesMap,
        rows: schedule.rows || [],
      })

      if (format === 'csv') {
        const csvRows = (schedule.rows || []).map((r) => ({
          group_id: String(r.group_id),
          timeslot_id: String(r.timeslot_id),
          subject_id: String(r.subject_id),
          teacher_id: String(r.teacher_id),
          room_id: String(r.room_id),
        }))
        // Exact 5-column header required by AI60-03 output_template.csv (UTF-8 without extra columns)
        const csv = rowsToCsv(OUTPUT_CSV_COLUMNS, csvRows, false)
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader('Content-Disposition', 'attachment; filename="output.csv"')
        res.setHeader('X-Schedule-Valid', String(validation.valid))
        return res.send(csv)
      }

      if (format === 'report') {
        const analytics =
          schedule.analytics ||
          computeScheduleAnalytics({
            tables: schedule.datasetSnapshot?.tables,
            rows: schedule.rows || [],
          })
        return res.json({
          scheduleId: schedule.id,
          name: schedule.name,
          datasetId: schedule.datasetId,
          datasetName: schedule.datasetName,
          datasetVersion: schedule.datasetVersion,
          solver: schedule.solver,
          strategy: schedule.strategy || 'block-packed-soft',
          solverStatus: schedule.solverStatus,
          seed: schedule.seed,
          elapsedMs: schedule.elapsedMs,
          rules: rulesMap,
          enabledRuleIds: schedule.enabledRuleIds || [],
          enabledCodes: schedule.enabledCodes || [],
          notices: schedule.notices || [],
          softMetrics: schedule.softMetrics || null,
          validation,
          analytics,
          exportedAt: new Date().toISOString(),
        })
      }

      if (format === 'html') {
        const analytics =
          schedule.analytics ||
          computeScheduleAnalytics({
            tables: schedule.datasetSnapshot?.tables,
            rows: schedule.rows || [],
          })
        const detail = enrichScheduleDetail(schedule)
        const html = renderScheduleHtml({
          schedule,
          enrichedRows: detail.rows,
          validation,
          analytics,
          view: req.query.view || 'all',
        })
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.setHeader('X-Schedule-Valid', String(validation.valid))
        return res.send(html)
      }

      throw new AppError(
        400,
        'INVALID_EXPORT_FORMAT',
        `ไม่รองรับรูปแบบการส่งออก "${format}" (ใช้ csv, report หรือ html)`
      )
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/available-slots', async (req, res, next) => {
    try {
      const schedule = await store.get('schedules', req.params.id)
      assertOwner(schedule, req.user.id)

      const blockId = req.body?.blockId ?? req.body?.eventId
      if (!blockId) {
        throw new AppError(400, 'VALIDATION_ERROR', 'กรุณาระบุ blockId เพื่อค้นหาช่วงเวลาว่าง')
      }

      const result = findAvailableSlots({
        schedule,
        blockId,
        requestedLength: req.body?.length,
        teacherId: req.body?.teacherId ?? req.body?.teacher_id,
        roomId: req.body?.roomId ?? req.body?.room_id,
      })

      return res.json({
        scheduleId: schedule.id,
        ...result,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/edit', async (req, res, next) => {
    try {
      const schedule = await store.get('schedules', req.params.id)
      assertOwner(schedule, req.user.id)

      const edited = applyScheduleEdit({
        schedule,
        payload: req.body || {},
      })

      const previewSchedule = {
        ...schedule,
        events: edited.events,
        rows: edited.rows,
        validation: edited.validation,
        analytics: edited.analytics,
      }

      if (!edited.dryRun) {
        const history = Array.isArray(schedule.editHistory) ? [...schedule.editHistory] : []
        history.push({
          action: edited.action,
          savedAt: new Date().toISOString(),
          events: structuredClone(schedule.events || []),
          rows: structuredClone(schedule.rows || []),
        })
        while (history.length > MAX_EDIT_HISTORY) history.shift()
        previewSchedule.editHistory = history
        previewSchedule.updatedAt = new Date().toISOString()
        await store.set('schedules', schedule.id, previewSchedule)
      }

      const detail = enrichScheduleDetail(previewSchedule)
      return res.json({
        scheduleId: schedule.id,
        action: edited.action,
        dryRun: edited.dryRun,
        applied: !edited.dryRun,
        valid: edited.validation.valid,
        canUndo: detail.canUndo,
        undoDepth: detail.undoDepth,
        events: detail.events,
        rows: detail.rows,
        validation: detail.validation,
        analytics: detail.analytics,
        notices: edited.notices,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/undo', async (req, res, next) => {
    try {
      const schedule = await store.get('schedules', req.params.id)
      assertOwner(schedule, req.user.id)

      const history = Array.isArray(schedule.editHistory) ? [...schedule.editHistory] : []
      if (history.length === 0) {
        throw new AppError(400, 'NOTHING_TO_UNDO', 'ไม่มีประวัติการแก้ไขให้ย้อนกลับ')
      }

      const previous = history.pop()
      const rulesMap = ruleIdsToMap(schedule.enabledRuleIds)
      const validation = validateScheduleRows({
        tables: schedule.datasetSnapshot?.tables,
        decisions: schedule.datasetSnapshot?.decisions,
        rulesMap,
        rows: previous.rows || [],
      })
      const analytics = computeScheduleAnalytics({
        tables: schedule.datasetSnapshot?.tables,
        rows: previous.rows || [],
      })

      const restored = {
        ...schedule,
        events: previous.events || [],
        rows: previous.rows || [],
        editHistory: history,
        validation,
        analytics,
        updatedAt: new Date().toISOString(),
      }
      await store.set('schedules', schedule.id, restored)

      const detail = enrichScheduleDetail(restored)
      return res.json({
        scheduleId: schedule.id,
        undoneAction: previous.action,
        canUndo: detail.canUndo,
        undoDepth: detail.undoDepth,
        valid: detail.validation.valid,
        events: detail.events,
        rows: detail.rows,
        validation: detail.validation,
        analytics: detail.analytics,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/compare-baseline', async (req, res, next) => {
    try {
      const schedule = await store.get('schedules', req.params.id)
      assertOwner(schedule, req.user.id)

      const rulesMap = ruleIdsToMap(schedule.enabledRuleIds)
      const runner = runPythonWorker({
        config,
        scriptName: 'baseline.py',
        payload: {
          tables: schedule.datasetSnapshot?.tables,
          decisions: schedule.datasetSnapshot?.decisions,
          rules: rulesMap,
          options: { seed: schedule.seed || 1 },
        },
        timeoutMs: 30000,
      })

      const { result: baseline } = await runner.promise
      const baselineValidation = validateScheduleRows({
        tables: schedule.datasetSnapshot?.tables,
        decisions: schedule.datasetSnapshot?.decisions,
        rulesMap,
        rows: baseline.rows || [],
      })

      return res.json({
        scheduleId: schedule.id,
        seed: schedule.seed,
        rules: rulesMap,
        enabledCodes: schedule.enabledCodes || [],
        cpSat: {
          solver: schedule.solver || 'OR-Tools CP-SAT',
          status: schedule.solverStatus,
          elapsedMs: schedule.elapsedMs,
          scheduledPeriods: schedule.rows?.length || 0,
          expectedPeriods: schedule.validation?.expectedPeriods || 0,
          valid: Boolean(schedule.validation?.valid),
          totalViolations: schedule.validation?.totalViolations ?? 0,
        },
        greedyBaseline: {
          solver: baseline.solver,
          status: baseline.status,
          elapsedMs: baseline.elapsedMs,
          scheduledPeriods: baseline.scheduledPeriods,
          unscheduledPeriods: baseline.unscheduledPeriods,
          expectedPeriods: baselineValidation.expectedPeriods,
          valid: baselineValidation.valid,
          totalViolations: baselineValidation.totalViolations,
          failedRules: baselineValidation.rules
            .filter((r) => r.enabled && !r.passed)
            .map((r) => ({ code: r.code, id: r.id, violations: r.violations })),
        },
      })
    } catch (err) {
      return next(err)
    }
  })

  return router
}
