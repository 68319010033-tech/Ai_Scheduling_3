import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createApp } from '../src/app.js'

function createClient(baseUrl) {
  const jar = new Map()
  function saveCookies(res) {
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : []
    for (const raw of setCookies) {
      const pair = raw.split(';')[0]
      const idx = pair.indexOf('=')
      if (idx <= 0) continue
      const name = pair.slice(0, idx).trim()
      const value = pair.slice(idx + 1).trim()
      if (value === '') jar.delete(name)
      else jar.set(name, value)
    }
  }
  return async function req(method, urlPath, body, extraHeaders = {}) {
    const headers = { ...extraHeaders }
    const ck = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
    if (ck) headers.Cookie = ck
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    saveCookies(res)
    const text = await res.text()
    let data = text
    try {
      data = JSON.parse(text)
    } catch {
      // raw text
    }
    return { status: res.status, data, headers: res.headers }
  }
}

async function pollJob(client, jobId, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = await client('GET', `/api/solve-jobs/${jobId}`)
    assert.equal(res.status, 200)
    if (['succeeded', 'failed', 'cancelled'].includes(res.data.status)) {
      return res.data
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Timed out waiting for job ${jobId}`)
}

function makeSmallCompleteFixture() {
  const timeslots = []
  let id = 1
  for (const day of ['Mon', 'Tue', 'Wed']) {
    for (let period = 1; period <= 10; period++) {
      timeslots.push({
        timeslot_id: String(id++),
        day,
        period: String(period),
        start: `${String(7 + period).padStart(2, '0')}:00`,
        end: `${String(8 + period).padStart(2, '0')}:00`,
      })
    }
  }

  return [
    {
      type: 'teacher',
      headers: ['teacher_id', 'teacher_name', 'role'],
      rows: [
        { teacher_id: 'NT01', teacher_name: 'Leader 1', role: 'Leader' },
        { teacher_id: 'NT02', teacher_name: 'Teacher 2', role: 'Teacher' },
      ],
    },
    {
      type: 'room',
      headers: ['room_id', 'room_name', 'room_type', 'capacity'],
      rows: [
        { room_id: 'NR01', room_name: 'Theory 1', room_type: 'Theory', capacity: '30' },
        { room_id: 'NL01', room_name: 'Lab 1', room_type: 'Lab', capacity: '35' },
      ],
    },
    {
      type: 'student_group',
      headers: ['group_id', 'group_name', 'student_count', 'advisor'],
      rows: [
        { group_id: 'NG01', group_name: 'Group 1', student_count: '28', advisor: 'NT01' },
      ],
    },
    {
      type: 'subject',
      headers: ['subject_id', 'subject_name', 'theory', 'practice', 'credit'],
      rows: [
        { subject_id: 'S_TH', subject_name: 'Theory Subj', theory: '2', practice: '0', credit: '2' },
        { subject_id: 'S_PR', subject_name: 'Practice Subj', theory: '1', practice: '2', credit: '2' },
        { subject_id: 'HR01', subject_name: 'Homeroom', theory: '1', practice: '0', credit: '0' },
        { subject_id: 'ACT01', subject_name: 'Activity', theory: '0', practice: '2', credit: '0' },
      ],
    },
    {
      type: 'teach',
      headers: ['teacher_id', 'subject_id'],
      rows: [
        { teacher_id: 'NT01', subject_id: 'HR01' },
        { teacher_id: 'NT01', subject_id: 'ACT01' },
        { teacher_id: 'NT02', subject_id: 'S_TH' },
        { teacher_id: 'NT02', subject_id: 'S_PR' },
      ],
    },
    {
      type: 'register',
      headers: ['group_id', 'subject_id'],
      rows: [
        { group_id: 'NG01', subject_id: 'S_TH' },
        { group_id: 'NG01', subject_id: 'S_PR' },
        { group_id: 'NG01', subject_id: 'HR01' },
        { group_id: 'NG01', subject_id: 'ACT01' },
      ],
    },
    {
      type: 'timeslot',
      headers: ['timeslot_id', 'day', 'period', 'start', 'end'],
      rows: timeslots,
    },
  ]
}

test('End-to-end solve job with all A-E rules, idempotency, export CSV/report, baseline compare, and dataset soft-delete retention', async () => {
  const app = createApp({ dbAdapter: 'memory' })
  const server = app.listen(0)
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const alice = createClient(baseUrl)
    const bob = createClient(baseUrl)

    await alice('POST', '/api/auth/register', {
      name: 'Alice',
      email: 'alice-solve@example.com',
      password: 'password123',
    })
    await bob('POST', '/api/auth/register', {
      name: 'Bob',
      email: 'bob-solve@example.com',
      password: 'password123',
    })

    const imp = await alice('POST', '/api/datasets/import', {
      name: 'Small Complete Fixture',
      files: makeSmallCompleteFixture(),
    })
    assert.equal(imp.status, 201)
    const dsId = imp.data.datasetId

    const allRules = {
      'room.type_match': true,
      'teacher.leader_meeting': true,
      'class.homeroom': true,
      'time.activity_lock': true,
      'block.consecutive_practice': true,
    }

    // Submit solve job with Idempotency-Key
    const idemKey = 'idem-test-001'
    const job1 = await alice(
      'POST',
      '/api/solve-jobs',
      { datasetId: dsId, datasetVersion: 1, rules: allRules, seed: 1 },
      { 'Idempotency-Key': idemKey }
    )
    assert.equal(job1.status, 202)
    assert.ok(job1.data.jobId)

    // Retry with same Idempotency-Key returns same jobId
    const job1Retry = await alice(
      'POST',
      '/api/solve-jobs',
      { datasetId: dsId, datasetVersion: 1, rules: allRules, seed: 1 },
      { 'Idempotency-Key': idemKey }
    )
    assert.equal(job1Retry.status, 202)
    assert.equal(job1Retry.data.jobId, job1.data.jobId)

    // Bob cannot view Alice's job
    const bobJob = await bob('GET', `/api/solve-jobs/${job1.data.jobId}`)
    assert.equal(bobJob.status, 403)

    // Poll to completion
    const finished = await pollJob(alice, job1.data.jobId)
    assert.equal(finished.status, 'succeeded')
    assert.ok(['OPTIMAL', 'FEASIBLE'].includes(finished.solverStatus))
    assert.equal(finished.validationValid, true)
    assert.equal(finished.totalViolations, 0)
    assert.ok(finished.scheduleId)

    const schId = finished.scheduleId

    // Bob cannot access Alice's schedule
    const bobSch = await bob('GET', `/api/schedules/${schId}`)
    assert.equal(bobSch.status, 403)

    // Save schedule, then delete dataset -> schedule MUST still open & export cleanly!
    const saved = await alice('POST', `/api/schedules/${schId}/save`, { name: 'Verified Plan A-E' })
    assert.equal(saved.status, 200)
    assert.equal(saved.data.saved, true)

    const delDs = await alice('DELETE', `/api/datasets/${dsId}`)
    assert.equal(delDs.status, 200)

    const schDetail = await alice('GET', `/api/schedules/${schId}`)
    assert.equal(schDetail.status, 200)
    assert.equal(schDetail.data.rows.length, 8)
    assert.equal(schDetail.data.validation.valid, true)

    // Independent re-validation endpoint
    const reval = await alice('POST', `/api/schedules/${schId}/validate`)
    assert.equal(reval.status, 200)
    assert.equal(reval.data.valid, true)
    assert.equal(reval.data.totalViolations, 0)

    // Export CSV matches exact AI60-03 5-column header
    const csvRes = await alice('GET', `/api/schedules/${schId}/export?format=csv`)
    assert.equal(csvRes.status, 200)
    const lines = csvRes.data.trim().split(/\r?\n/)
    assert.equal(lines[0], 'group_id,timeslot_id,subject_id,teacher_id,room_id')
    assert.equal(lines.length, 9) // header + 8 period rows

    // Export report JSON
    const repRes = await alice('GET', `/api/schedules/${schId}/export?format=report`)
    assert.equal(repRes.status, 200)
    assert.equal(repRes.data.validation.valid, true)
    assert.ok(repRes.data.analytics.teacherWorkloads.length === 2)

    // Compare against Greedy Baseline
    const cmpRes = await alice('POST', `/api/schedules/${schId}/compare-baseline`)
    assert.equal(cmpRes.status, 200)
    assert.equal(cmpRes.data.cpSat.valid, true)
    assert.equal(typeof cmpRes.data.greedyBaseline.elapsedMs, 'number')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('Infeasible case returns clean solverStatus INFEASIBLE with Thai diagnosis (not 500)', async () => {
  const app = createApp({ dbAdapter: 'memory' })
  const server = app.listen(0)
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const client = createClient(baseUrl)
    await client('POST', '/api/auth/register', {
      name: 'Infeasible Tester',
      email: 'infeas@example.com',
      password: 'password123',
    })

    // Make Lab room capacity too small for NG01 (28 students > 20 Lab cap) -> impossible when Rule A is ON
    const files = makeSmallCompleteFixture()
    files[1].rows[1].capacity = '20'

    const imp = await client('POST', '/api/datasets/import', { files })
    assert.equal(imp.status, 201)
    assert.equal(imp.data.valid, true) // still valid without Rule A (NR01 has capacity 30)

    const job = await client('POST', '/api/solve-jobs', {
      datasetId: imp.data.datasetId,
      datasetVersion: 1,
      rules: { 'room.type_match': true },
      seed: 1,
    })
    assert.equal(job.status, 202)

    const finished = await pollJob(client, job.data.jobId)
    assert.equal(finished.status, 'failed')
    assert.equal(finished.solverStatus, 'INFEASIBLE')
    assert.ok(finished.diagnosis.length > 0)
    assert.equal(finished.diagnosis[0].code, 'NO_ELIGIBLE_ROOM')
    assert.ok(finished.diagnosis[0].problem)
    assert.ok(finished.diagnosis[0].where && finished.diagnosis[0].where.table === 'room.csv')
    assert.ok(finished.diagnosis[0].howToFix)
    assert.ok(finished.error.howToFix)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('Combinatorial INFEASIBLE pinpoints exact bottleneck, conflicting rule, unschedulable block, and howToFix', async () => {
  const app = createApp({ dbAdapter: 'memory' })
  const server = app.listen(0)
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const client = createClient(baseUrl)
    await client('POST', '/api/auth/register', {
      name: 'Diag Tester',
      email: 'diag@example.com',
      password: 'password123',
    })

    // 2 groups both register ACT01, Rule D locks both to Wed P8-P9, but ONLY 1 teacher (NT01) can teach ACT01!
    const files = makeSmallCompleteFixture()
    files[2].rows.push({ group_id: 'NG02', group_name: 'Group 2', student_count: '25', advisor: 'NT02' })
    files[5].rows.push({ group_id: 'NG02', subject_id: 'ACT01' })

    const imp = await client('POST', '/api/datasets/import', { files })
    assert.equal(imp.status, 201)

    const job = await client('POST', '/api/solve-jobs', {
      datasetId: imp.data.datasetId,
      datasetVersion: 1,
      rules: ['D'],
      seed: 1,
    })
    assert.equal(job.status, 202)

    const finished = await pollJob(client, job.data.jobId, 20000)
    assert.equal(finished.status, 'failed')
    assert.equal(finished.solverStatus, 'INFEASIBLE')

    const codes = finished.diagnosis.map((d) => d.code)
    assert.ok(codes.includes('ACT01_TEACHER_SHORTAGE'), `Expected ACT01_TEACHER_SHORTAGE in ${codes}`)
    assert.ok(codes.includes('RULE_CONFLICT_ISOLATED'), `Expected RULE_CONFLICT_ISOLATED in ${codes}`)
    assert.ok(
      codes.includes('UNSCHEDULABLE_BLOCKS_PINPOINTED'),
      `Expected UNSCHEDULABLE_BLOCKS_PINPOINTED in ${codes}`
    )

    // Every diagnosis item must include problem, where, and howToFix
    for (const d of finished.diagnosis) {
      assert.ok(d.problem && d.problem.length > 0)
      assert.ok(d.where && typeof d.where === 'object')
      assert.ok(d.howToFix && d.howToFix.length > 0)
    }

    const ruleDiag = finished.diagnosis.find((d) => d.code === 'RULE_CONFLICT_ISOLATED')
    assert.deepEqual(ruleDiag.where.rules, ['D'])
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('Solve real AI60-03 dataset with ALL 5 rules (A+B+C+D+E) enabled via API', async (t) => {
  const dataDir =
    'C:\\Users\\IT-Coding-01\\.gemini\\antigravity\\brain\\8f499a35-396b-47ff-aba1-cc74db581a99\\scratch\\packet\\DATA'
  if (!fs.existsSync(dataDir)) {
    t.skip('Real AI60-03 packet directory not found locally')
    return
  }

  const app = createApp({ dbAdapter: 'memory' })
  const server = app.listen(0)
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const client = createClient(baseUrl)
    await client('POST', '/api/auth/register', {
      name: 'Real Solver',
      email: 'realsolver@example.com',
      password: 'password123',
    })

    const types = ['teacher', 'room', 'student_group', 'teach', 'timeslot', 'register', 'subject']
    const files = types.map((type) => ({
      type,
      sourceName: `${type}.csv`,
      csvText: fs.readFileSync(path.join(dataDir, `${type}.csv`), 'utf8'),
    }))

    const imp = await client('POST', '/api/datasets/import', {
      name: 'AI60-03 Official',
      files,
    })
    assert.equal(imp.status, 201)

    const job = await client('POST', '/api/solve-jobs', {
      datasetId: imp.data.datasetId,
      datasetVersion: 1,
      rules: ['A', 'B', 'C', 'D', 'E'],
      seed: 1,
    })
    assert.equal(job.status, 202)

    const finished = await pollJob(client, job.data.jobId, 30000)
    assert.equal(finished.status, 'succeeded')
    assert.equal(finished.validationValid, true)
    assert.equal(finished.totalViolations, 0)

    const csvRes = await client('GET', `/api/schedules/${finished.scheduleId}/export?format=csv`)
    assert.equal(csvRes.status, 200)
    const lines = csvRes.data.trim().split(/\r?\n/)
    assert.equal(lines[0], 'group_id,timeslot_id,subject_id,teacher_id,room_id')
    assert.equal(lines.length, 271) // header + 270 period rows

    const detail = await client('GET', `/api/schedules/${finished.scheduleId}`)
    assert.equal(detail.status, 200)
    assert.ok(Array.isArray(detail.data.notices) && detail.data.notices.length > 0)
    assert.equal(detail.data.softMetrics.latePeriodsAfter10, 0)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('12-period dataset: fits within P1-P10 when possible, spills to P11+ with explanation when forced', async () => {
  const app = createApp({ dbAdapter: 'memory' })
  const server = app.listen(0)
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const client = createClient(baseUrl)
    await client('POST', '/api/auth/register', {
      name: 'Soft Tester',
      email: 'soft-periods@example.com',
      password: 'password123',
    })

    // Single day with 12 periods (P5 is lunch -> 9 slots in P1-P10, 11 total slots in P1-P12)
    const timeslots12 = []
    for (let p = 1; p <= 12; p++) {
      timeslots12.push({
        timeslot_id: String(p),
        day: 'Mon',
        period: String(p),
        start: `${String(7 + p).padStart(2, '0')}:00`,
        end: `${String(8 + p).padStart(2, '0')}:00`,
      })
    }

    const baseFiles = (totalPeriods) => {
      const subjects = []
      const teach = []
      const register = []
      for (let i = 1; i <= totalPeriods; i++) {
        const sid = `SUB_${i}`
        subjects.push({ subject_id: sid, subject_name: `Sub ${i}`, theory: '1', practice: '0', credit: '1' })
        teach.push({ teacher_id: 'NT01', subject_id: sid })
        register.push({ group_id: 'NG01', subject_id: sid })
      }
      return [
        { type: 'teacher', headers: ['teacher_id', 'teacher_name', 'role'], rows: [{ teacher_id: 'NT01', teacher_name: 'T1', role: 'Teacher' }] },
        { type: 'room', headers: ['room_id', 'room_name', 'room_type', 'capacity'], rows: [{ room_id: 'NR01', room_name: 'R1', room_type: 'Theory', capacity: '40' }] },
        { type: 'student_group', headers: ['group_id', 'group_name', 'student_count', 'advisor'], rows: [{ group_id: 'NG01', group_name: 'G1', student_count: '25', advisor: 'NT01' }] },
        { type: 'subject', headers: ['subject_id', 'subject_name', 'theory', 'practice', 'credit'], rows: subjects },
        { type: 'teach', headers: ['teacher_id', 'subject_id'], rows: teach },
        { type: 'register', headers: ['group_id', 'subject_id'], rows: register },
        { type: 'timeslot', headers: ['timeslot_id', 'day', 'period', 'start', 'end'], rows: timeslots12 },
      ]
    }

    // Case A: 8 periods fit inside P1-P10 -> 0 periods > 10
    const impA = await client('POST', '/api/datasets/import', { files: baseFiles(8) })
    const jobA = await client('POST', '/api/solve-jobs', { datasetId: impA.data.datasetId, datasetVersion: 1, rules: {}, seed: 1 })
    const doneA = await pollJob(client, jobA.data.jobId)
    assert.equal(doneA.status, 'succeeded')
    assert.equal(doneA.validationValid, true)
    const detA = await client('GET', `/api/schedules/${doneA.scheduleId}`)
    assert.equal(detA.data.softMetrics.latePeriodsAfter10, 0)
    assert.ok(detA.data.notices.some((n) => n.code === 'FIT_WITHIN_10_PERIODS_SOFT'))

    // Case B: 10 periods on 1 day (P5 lunch leaves only 9 slots in P1-P10) -> must use 1 slot > P10 while staying <= 10/day (H3)
    const impB = await client('POST', '/api/datasets/import', { files: baseFiles(10) })
    const jobB = await client('POST', '/api/solve-jobs', { datasetId: impB.data.datasetId, datasetVersion: 1, rules: {}, seed: 1 })
    const doneB = await pollJob(client, jobB.data.jobId)
    assert.equal(doneB.status, 'succeeded')
    assert.equal(doneB.validationValid, true)
    const detB = await client('GET', `/api/schedules/${doneB.scheduleId}`)
    assert.equal(detB.data.softMetrics.latePeriodsAfter10, 1)
    const spillNotice = detB.data.notices.find((n) => n.code === 'SPILLED_PAST_PERIOD_10')
    assert.ok(spillNotice)
    assert.deepEqual(spillNotice.affectedGroups, ['NG01'])
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
