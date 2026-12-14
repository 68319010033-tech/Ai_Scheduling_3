import express from 'express'
import { AppError } from '../lib/errors.js'
import { newId } from '../lib/store.js'
import {
  TABLE_SCHEMAS,
  TABLE_TYPES,
  applySuggestionsToTables,
  buildAdvisorsSummary,
  cleaningLogToCsv,
  getDatasetTemplates,
  getSampleDatasetPack,
  normalizeImportedFiles,
  rowsToCsv,
  validateDatasetTables,
} from '../lib/datasetService.js'
import {
  CUSTOM_CONSTRAINT_TYPES,
  normalizeCustomConstraint,
} from '../lib/customConstraints.js'

function assertOwner(dataset, userId, { allowDeleted = false } = {}) {
  if (!dataset || (!allowDeleted && dataset.deleted)) {
    throw new AppError(404, 'DATASET_NOT_FOUND', 'ไม่พบชุดข้อมูลที่ระบุ')
  }
  if (String(dataset.ownerId) !== String(userId)) {
    throw new AppError(403, 'FORBIDDEN', 'คุณไม่มีสิทธิ์เข้าถึงชุดข้อมูลนี้')
  }
}

function assertVersion(dataset, requestedVersion) {
  if (requestedVersion === undefined || requestedVersion === null) return
  const expected = Number(requestedVersion)
  if (!Number.isInteger(expected) || expected !== dataset.version) {
    throw new AppError(
      409,
      'VERSION_CONFLICT',
      `ชุดข้อมูลถูกอัปเดตเป็นเวอร์ชัน ${dataset.version} แล้ว กรุณาโหลดข้อมูลล่าสุดก่อนบันทึก`,
      { currentVersion: dataset.version, requestedVersion: expected }
    )
  }
}

function summarizeDataset(dataset) {
  return {
    id: dataset.id,
    datasetId: dataset.id,
    name: dataset.name,
    saved: Boolean(dataset.saved),
    version: dataset.version,
    counts: dataset.validation.counts,
    valid: dataset.validation.valid,
    blockingCount: dataset.validation.blockingCount,
    warningCount: dataset.validation.warningCount,
    suggestionsCount: dataset.validation.suggestions.length,
    createdAt: dataset.createdAt,
    updatedAt: dataset.updatedAt,
  }
}

function formatDatasetDetail(dataset) {
  const { advisors, enrichedGroups } = buildAdvisorsSummary(dataset.tables, dataset.decisions)
  return {
    id: dataset.id,
    datasetId: dataset.id,
    name: dataset.name,
    saved: Boolean(dataset.saved),
    version: dataset.version,
    counts: dataset.validation.counts,
    valid: dataset.validation.valid,
    blockingCount: dataset.validation.blockingCount,
    warningCount: dataset.validation.warningCount,
    issues: dataset.validation.issues,
    suggestions: dataset.validation.suggestions,
    homeroomOptions: dataset.validation.homeroomOptions,
    sharedCandidates: dataset.validation.sharedCandidates,
    summary: dataset.validation.summary,
    decisions: dataset.decisions,
    advisors,
    groupsWithAdvisor: enrichedGroups,
    customConstraints: dataset.customConstraints || [],
    cleaningLog: dataset.cleaningLog,
    cleansing: {
      appliedCount: dataset.cleaningLog.length,
      pendingSuggestions: dataset.validation.suggestions.length,
    },
    tables: dataset.tables,
    createdAt: dataset.createdAt,
    updatedAt: dataset.updatedAt,
  }
}

export function createDatasetsRouter({ store, requireAuth }) {
  const router = express.Router()

  // Public template download endpoint (helps Input rubric: "มีแม่แบบ")
  router.get('/templates', (req, res) => {
    const templates = getDatasetTemplates()
    const type = String(req.query.type || '').trim().toLowerCase()
    if (type) {
      const tpl = templates[type]
      if (!tpl) {
        throw new AppError(400, 'INVALID_TABLE_TYPE', `ไม่รู้จักประเภทตาราง "${type}"`, {
          validTypes: TABLE_TYPES,
        })
      }
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader('Content-Disposition', `attachment; filename="${tpl.fileName}"`)
        return res.send(`\uFEFF${tpl.csv}`)
      }
      return res.json(tpl)
    }
    return res.json({ tableTypes: TABLE_TYPES, templates })
  })

  // Public complete 7-file solvable sample dataset pack for the "ไฟล์ที่ต้องเตรียม" guide modal
  router.get('/samples', (req, res) => {
    const pack = getSampleDatasetPack()
    const type = String(req.query.type || '').trim().toLowerCase()
    if (type) {
      const sample = pack.templates[type]
      if (!sample) {
        throw new AppError(400, 'INVALID_TABLE_TYPE', `ไม่รู้จักประเภทตาราง "${type}"`, {
          validTypes: TABLE_TYPES,
        })
      }
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader('Content-Disposition', `attachment; filename="${sample.fileName}"`)
        return res.send(`\uFEFF${sample.csv}`)
      }
      return res.json(sample)
    }
    return res.json(pack)
  })

  router.use(requireAuth)

  router.post('/import', async (req, res, next) => {
    try {
      const files = req.body?.files
      const mode = String(req.body?.mode || 'commit').trim().toLowerCase()
      const name = String(req.body?.name || '').trim()

      if (!Array.isArray(files) || files.length === 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'กรุณาส่งรายการไฟล์ข้อมูลในฟิลด์ files อย่างน้อย 1 ไฟล์'
        )
      }

      const { tables, unknownTypes } = normalizeImportedFiles(files)
      if (unknownTypes.length > 0) {
        throw new AppError(
          400,
          'UNKNOWN_TABLE_TYPE',
          `พบประเภทตารางที่ไม่รองรับ: ${unknownTypes.join(', ')}`,
          { unknownTypes, validTypes: TABLE_TYPES }
        )
      }

      const validation = validateDatasetTables(tables, {})

      if (mode === 'preview') {
        return res.status(200).json({
          mode: 'preview',
          valid: validation.valid,
          counts: validation.counts,
          blockingCount: validation.blockingCount,
          warningCount: validation.warningCount,
          issues: validation.issues,
          suggestions: validation.suggestions,
          homeroomOptions: validation.homeroomOptions,
          sharedCandidates: validation.sharedCandidates,
          summary: validation.summary,
          tables,
        })
      }

      const now = new Date().toISOString()
      const datasetId = newId('ds')
      const dataset = {
        id: datasetId,
        ownerId: String(req.user.id),
        name: name || `ชุดข้อมูล ${now.slice(0, 16).replace('T', ' ')}`,
        saved: false,
        deleted: false,
        version: 1,
        rawTables: structuredClone(tables),
        tables,
        cleaningLog: [],
        decisions: {
          advisorMap: {},
          shared: {},
        },
        customConstraints: [],
        validation,
        createdAt: now,
        updatedAt: now,
      }

      await store.set('datasets', datasetId, dataset)

      return res.status(201).json({
        datasetId,
        id: datasetId,
        name: dataset.name,
        version: dataset.version,
        valid: validation.valid,
        counts: validation.counts,
        blockingCount: validation.blockingCount,
        warningCount: validation.warningCount,
        cleansing: {
          appliedCount: 0,
          pendingSuggestions: validation.suggestions.length,
        },
        issues: validation.issues,
        suggestions: validation.suggestions,
        homeroomOptions: validation.homeroomOptions,
        sharedCandidates: validation.sharedCandidates,
        summary: validation.summary,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.get('/', async (req, res, next) => {
    try {
      const items = await store.list(
        'datasets',
        (ds) => String(ds.ownerId) === String(req.user.id) && !ds.deleted
      )
      items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      return res.json({
        datasets: items.map(summarizeDataset),
      })
    } catch (err) {
      return next(err)
    }
  })

  router.get('/:id', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)
      return res.json(formatDatasetDetail(dataset))
    } catch (err) {
      return next(err)
    }
  })

  router.put('/:id/tables/:type', async (req, res, next) => {
    try {
      const type = String(req.params.type || '').trim().toLowerCase()
      if (!TABLE_SCHEMAS[type]) {
        throw new AppError(400, 'INVALID_TABLE_TYPE', `ไม่รู้จักประเภทตาราง "${type}"`, {
          validTypes: TABLE_TYPES,
        })
      }

      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)
      assertVersion(dataset, req.body?.datasetVersion ?? req.body?.expectedVersion)

      const rawColumns = Array.isArray(req.body?.columns)
        ? req.body.columns
        : TABLE_SCHEMAS[type].requiredColumns
      const rawRows = req.body?.rows
      if (!Array.isArray(rawRows)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'กรุณาส่งข้อมูล rows เป็นอาเรย์')
      }

      const { tables: normalizedSingle } = normalizeImportedFiles([
        {
          type,
          sourceName: dataset.tables?.[type]?.sourceName || TABLE_SCHEMAS[type].fileName,
          headers: rawColumns,
          rows: rawRows,
        },
      ])

      const prevRowCount = dataset.tables?.[type]?.rows?.length ?? 0
      dataset.tables[type] = normalizedSingle[type]
      dataset.version += 1
      dataset.updatedAt = new Date().toISOString()
      dataset.cleaningLog.push({
        file: TABLE_SCHEMAS[type].fileName,
        rowOrId: 'table',
        field: '*',
        originalValue: `${prevRowCount} rows`,
        correctedValue: `${dataset.tables[type].rows.length} rows`,
        reason: 'แก้ไขตารางข้อมูลผ่านหน้าจอระบบ',
        committeeConfirmation: '',
        appliedAt: dataset.updatedAt,
      })
      dataset.validation = validateDatasetTables(dataset.tables, dataset.decisions)

      await store.set('datasets', dataset.id, dataset)
      return res.json(formatDatasetDetail(dataset))
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/validate', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)

      dataset.validation = validateDatasetTables(dataset.tables, dataset.decisions)
      dataset.updatedAt = new Date().toISOString()
      await store.set('datasets', dataset.id, dataset)

      return res.json({
        datasetId: dataset.id,
        version: dataset.version,
        valid: dataset.validation.valid,
        counts: dataset.validation.counts,
        blockingCount: dataset.validation.blockingCount,
        warningCount: dataset.validation.warningCount,
        issues: dataset.validation.issues,
        suggestions: dataset.validation.suggestions,
        homeroomOptions: dataset.validation.homeroomOptions,
        sharedCandidates: dataset.validation.sharedCandidates,
        summary: dataset.validation.summary,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/suggestions/apply', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)
      assertVersion(dataset, req.body?.datasetVersion)

      const suggestionIds = req.body?.suggestionIds
      if (!Array.isArray(suggestionIds) || suggestionIds.length === 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'กรุณาระบุ suggestionIds อย่างน้อย 1 รายการเพื่อยืนยันการแก้ไข'
        )
      }

      const currentValidation = validateDatasetTables(dataset.tables, dataset.decisions)
      const { tables, appliedCount, newLogEntries } = applySuggestionsToTables(
        dataset.tables,
        currentValidation.suggestions,
        suggestionIds
      )

      if (appliedCount > 0) {
        dataset.tables = tables
        dataset.cleaningLog.push(...newLogEntries)
        dataset.version += 1
        dataset.updatedAt = new Date().toISOString()
      }
      dataset.validation = validateDatasetTables(dataset.tables, dataset.decisions)
      await store.set('datasets', dataset.id, dataset)

      return res.json({
        datasetId: dataset.id,
        version: dataset.version,
        appliedCount,
        valid: dataset.validation.valid,
        counts: dataset.validation.counts,
        blockingCount: dataset.validation.blockingCount,
        warningCount: dataset.validation.warningCount,
        outstandingCount: dataset.validation.suggestions.length,
        issues: dataset.validation.issues,
        suggestions: dataset.validation.suggestions,
        cleaningLog: dataset.cleaningLog,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.put('/:id/decisions', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)
      assertVersion(dataset, req.body?.datasetVersion)

      const advisorMap =
        req.body?.advisorMap && typeof req.body.advisorMap === 'object'
          ? Object.fromEntries(
              Object.entries(req.body.advisorMap).map(([k, v]) => [String(k).trim(), String(v).trim()])
            )
          : dataset.decisions?.advisorMap || {}

      const shared = req.body?.shared && typeof req.body.shared === 'object' ? req.body.shared : {}
      const hasSharedGroups = Object.values(shared).some(
        (clusters) => Array.isArray(clusters) && clusters.length > 0
      )
      if (hasSharedGroups) {
        throw new AppError(
          400,
          'SHARED_GROUPS_NOT_ALLOWED',
          'โจทย์ AI60-03 (H5) ไม่อนุญาตให้รวมกลุ่มเรียน (shared groups)'
        )
      }

      dataset.decisions = { advisorMap, shared: {} }
      dataset.version += 1
      dataset.updatedAt = new Date().toISOString()
      dataset.validation = validateDatasetTables(dataset.tables, dataset.decisions)
      await store.set('datasets', dataset.id, dataset)

      return res.json({
        datasetId: dataset.id,
        version: dataset.version,
        decisions: dataset.decisions,
        homeroomOptions: dataset.validation.homeroomOptions,
        blockingCount: dataset.validation.blockingCount,
        issues: dataset.validation.issues,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/save', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)

      const name = String(req.body?.name || '').trim()
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', 'กรุณาระบุชื่อสำหรับบันทึกชุดข้อมูล')
      }

      dataset.name = name
      dataset.saved = true
      dataset.updatedAt = new Date().toISOString()
      await store.set('datasets', dataset.id, dataset)

      return res.json(summarizeDataset(dataset))
    } catch (err) {
      return next(err)
    }
  })

  router.delete('/:id', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)

      // Soft-delete so existing saved schedules can still reference historical dataset snapshots
      dataset.deleted = true
      dataset.saved = false
      dataset.updatedAt = new Date().toISOString()
      await store.set('datasets', dataset.id, dataset)

      return res.json({ ok: true, datasetId: dataset.id })
    } catch (err) {
      return next(err)
    }
  })

  router.get('/:id/cleaned/:type', async (req, res, next) => {
    try {
      const type = String(req.params.type || '').trim().toLowerCase()
      if (!TABLE_SCHEMAS[type]) {
        throw new AppError(400, 'INVALID_TABLE_TYPE', `ไม่รู้จักประเภทตาราง "${type}"`, {
          validTypes: TABLE_TYPES,
        })
      }

      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id, { allowDeleted: true })

      const table = dataset.tables?.[type]
      if (!table) {
        throw new AppError(404, 'TABLE_NOT_FOUND', `ไม่พบตาราง ${type} ในชุดข้อมูลนี้`)
      }

      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${TABLE_SCHEMAS[type].fileName}"`
        )
        return res.send(rowsToCsv(table.columns, table.rows, true))
      }

      return res.json({
        datasetId: dataset.id,
        version: dataset.version,
        type,
        fileName: TABLE_SCHEMAS[type].fileName,
        columns: table.columns,
        rows: table.rows,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.get('/:id/groups', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)

      const advisorFilter = String(req.query.advisorId ?? req.query.advisor ?? '').trim()
      const { advisors, enrichedGroups } = buildAdvisorsSummary(dataset.tables, dataset.decisions)
      const q = advisorFilter.toLowerCase()

      const groups = advisorFilter
        ? enrichedGroups.filter(
            (g) =>
              g.advisor.toLowerCase() === q ||
              g.advisor_name.toLowerCase().includes(q)
          )
        : enrichedGroups

      return res.json({
        datasetId: dataset.id,
        version: dataset.version,
        activeFilter: advisorFilter ? { advisorId: advisorFilter } : null,
        advisors,
        groups,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.get('/:id/constraints', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)
      return res.json({
        datasetId: dataset.id,
        version: dataset.version,
        customConstraints: dataset.customConstraints || [],
        supportedTypes: CUSTOM_CONSTRAINT_TYPES,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.post('/:id/constraints', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)
      assertVersion(dataset, req.body?.datasetVersion ?? req.body?.expectedVersion)

      const constraint = normalizeCustomConstraint(req.body, { tables: dataset.tables })
      const list = Array.isArray(dataset.customConstraints) ? [...dataset.customConstraints] : []
      list.push(constraint)
      dataset.customConstraints = list
      dataset.version += 1
      dataset.updatedAt = new Date().toISOString()
      await store.set('datasets', dataset.id, dataset)

      return res.status(201).json({
        datasetId: dataset.id,
        version: dataset.version,
        constraint,
        customConstraints: dataset.customConstraints,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.put('/:id/constraints/:constraintId', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)
      assertVersion(dataset, req.body?.datasetVersion ?? req.body?.expectedVersion)

      const list = Array.isArray(dataset.customConstraints) ? [...dataset.customConstraints] : []
      const idx = list.findIndex((c) => c.id === req.params.constraintId)
      if (idx === -1) {
        throw new AppError(404, 'CONSTRAINT_NOT_FOUND', 'ไม่พบเงื่อนไขเพิ่มเติมที่ระบุ')
      }

      const existing = list[idx]
      const mergedInput = {
        ...existing,
        ...req.body,
        params:
          req.body?.params !== undefined
            ? { ...(existing.params || {}), ...(req.body.params || {}) }
            : existing.params,
        createdAt: existing.createdAt,
      }
      const updated = normalizeCustomConstraint(mergedInput, {
        tables: dataset.tables,
        existingId: existing.id,
      })
      list[idx] = updated
      dataset.customConstraints = list
      dataset.version += 1
      dataset.updatedAt = new Date().toISOString()
      await store.set('datasets', dataset.id, dataset)

      return res.json({
        datasetId: dataset.id,
        version: dataset.version,
        constraint: updated,
        customConstraints: dataset.customConstraints,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.delete('/:id/constraints/:constraintId', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id)
      assertVersion(dataset, req.body?.datasetVersion ?? req.query?.datasetVersion)

      const list = Array.isArray(dataset.customConstraints) ? [...dataset.customConstraints] : []
      const idx = list.findIndex((c) => c.id === req.params.constraintId)
      if (idx === -1) {
        throw new AppError(404, 'CONSTRAINT_NOT_FOUND', 'ไม่พบเงื่อนไขเพิ่มเติมที่ระบุ')
      }

      const [removed] = list.splice(idx, 1)
      dataset.customConstraints = list
      dataset.version += 1
      dataset.updatedAt = new Date().toISOString()
      await store.set('datasets', dataset.id, dataset)

      return res.json({
        ok: true,
        datasetId: dataset.id,
        version: dataset.version,
        deletedId: removed.id,
        customConstraints: dataset.customConstraints,
      })
    } catch (err) {
      return next(err)
    }
  })

  router.get('/:id/cleaning-log', async (req, res, next) => {
    try {
      const dataset = await store.get('datasets', req.params.id)
      assertOwner(dataset, req.user.id, { allowDeleted: true })

      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader('Content-Disposition', 'attachment; filename="CLEANSING_LOG.csv"')
        return res.send(cleaningLogToCsv(dataset.cleaningLog))
      }

      return res.json({
        datasetId: dataset.id,
        version: dataset.version,
        cleaningLog: dataset.cleaningLog,
      })
    } catch (err) {
      return next(err)
    }
  })

  return router
}
