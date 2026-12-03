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
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
