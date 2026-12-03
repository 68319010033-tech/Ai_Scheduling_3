import test from 'node:test'
import assert from 'node:assert/strict'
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
      // raw HTML / text
    }
    return { status: res.status, data, headers: res.headers }
  }
}

async function pollJob(client, jobId) {
  for (let i = 0; i < 150; i++) {
    const res = await client('GET', `/api/solve-jobs/${jobId}`)
    assert.equal(res.status, 200)
    if (['succeeded', 'failed', 'cancelled'].includes(res.data.status)) {
      return res.data
    }
    await new Promise((r) => setTimeout(r, 120))
  }
  throw new Error(`Timed out waiting for job ${jobId}`)
}

function makeFixture() {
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
        { room_id: 'NR01', room_name: 'Theory 1', room_type: 'Theory', capacity: '35' },
        { room_id: 'NL01', room_name: 'Lab 1', room_type: 'Lab', capacity: '35' },
      ],
    },
    {
      type: 'student_group',
      headers: ['group_id', 'group_name', 'student_count', 'advisor'],
      rows: [{ group_id: 'NG01', group_name: 'Group 1', student_count: '28', advisor: 'NT01' }],
    },
    {
      type: 'subject',
      headers: ['subject_id', 'subject_name', 'theory', 'practice', 'credit'],
      rows: [
        { subject_id: 'S_TH', subject_name: 'Thai', theory: '2', practice: '0', credit: '2' },
        { subject_id: 'S_PR', subject_name: 'Web Dev', theory: '1', practice: '2', credit: '2' },
      ],
    },
    {
      type: 'teach',
      headers: ['teacher_id', 'subject_id'],
      rows: [
        { teacher_id: 'NT01', subject_id: 'S_TH' },
        { teacher_id: 'NT02', subject_id: 'S_PR' },
      ],
    },
    {
      type: 'register',
      headers: ['group_id', 'subject_id'],
      rows: [
        { group_id: 'NG01', subject_id: 'S_TH' },
        { group_id: 'NG01', subject_id: 'S_PR' },
      ],
    },
    {
      type: 'timeslot',
      headers: ['timeslot_id', 'day', 'period', 'start', 'end'],
      rows: timeslots,
    },
  ]
}

test('X-Request-Id tracing, sequential solve queue (no simultaneous runs), stale-job recovery, undo, and HTML export', async () => {
  const app = createApp({ dbAdapter: 'memory', maxConcurrentSolves: 1 })
  const server = app.listen(0)
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const client = createClient(baseUrl)

    // 1. X-Request-Id header & error propagation
    const customReqId = 'req_custom_trace_01'
    const healthRes = await client('GET', '/api/health', undefined, { 'X-Request-Id': customReqId })
    assert.equal(healthRes.status, 200)
    assert.equal(healthRes.headers.get('x-request-id'), customReqId)

    const notFound = await client('GET', '/api/does-not-exist')
    assert.equal(notFound.status, 404)
    assert.ok(notFound.headers.get('x-request-id'))
    assert.equal(notFound.data.error.requestId, notFound.headers.get('x-request-id'))

    const reg = await client('POST', '/api/auth/register', {
      name: 'Queue Tester',
      email: 'queue@example.com',
      password: 'password123',
    })
    assert.equal(reg.status, 201)
    const userId = reg.data.user.id

    const imp = await client('POST', '/api/datasets/import', {
      name: 'Queue Fixture',
      files: makeFixture(),
    })
    assert.equal(imp.status, 201)
    const dsId = imp.data.datasetId

    // 2. Submit two solve jobs back-to-back -> must execute strictly sequentially (job2.startedAt >= job1.finishedAt)
    const [j1Res, j2Res] = await Promise.all([
      client('POST', '/api/solve-jobs', { datasetId: dsId, datasetVersion: 1, rules: ['A', 'E'], seed: 1 }),
      client('POST', '/api/solve-jobs', { datasetId: dsId, datasetVersion: 1, rules: ['A', 'E'], seed: 2 }),
    ])
    assert.equal(j1Res.status, 202)
    assert.equal(j2Res.status, 202)
    assert.equal(j1Res.data.maxConcurrentSolves, 1)

    const qStatus = await client('GET', '/api/solve-jobs/queue/status')
    assert.equal(qStatus.status, 200)
    assert.equal(qStatus.data.maxConcurrentSolves, 1)

    const [j1Done, j2Done] = await Promise.all([
      pollJob(client, j1Res.data.jobId),
      pollJob(client, j2Res.data.jobId),
    ])
    assert.equal(j1Done.status, 'succeeded')
    assert.equal(j2Done.status, 'succeeded')
    assert.ok(j1Done.startedAt && j1Done.finishedAt && j2Done.startedAt && j2Done.finishedAt)

    // Verify zero overlap between job1 and job2 execution windows
    const j1Start = Date.parse(j1Done.startedAt)
    const j1End = Date.parse(j1Done.finishedAt)
    const j2Start = Date.parse(j2Done.startedAt)
    const j2End = Date.parse(j2Done.finishedAt)
    const nonOverlapping = j2Start >= j1End || j1Start >= j2End
    assert.equal(nonOverlapping, true, `Expected sequential solve execution, got [${j1Start},${j1End}] vs [${j2Start},${j2End}]`)

    // 3. Stale/orphaned job recovery (simulates Render restart leaving a running job in DB)
    const orphanId = 'job_orphan_restart_01'
    await app.locals.store.set('solveJobs', orphanId, {
      id: orphanId,
      ownerId: userId,
      datasetId: dsId,
      datasetVersion: 1,
      status: 'running',
      seed: 1,
      enabledRuleIds: [],
      enabledCodes: [],
      createdAt: new Date().toISOString(),
    })
    const recovered = await client('GET', `/api/solve-jobs/${orphanId}`)
    assert.equal(recovered.status, 200)
    assert.equal(recovered.data.status, 'failed')
    assert.equal(recovered.data.solverStatus, 'SERVER_RESTARTED')
    assert.ok(recovered.data.error.howToFix)

    // 4. Manual Edit Undo
    const schId = j1Done.scheduleId
    const before = await client('GET', `/api/schedules/${schId}`)
    assert.equal(before.data.canUndo, false)
    const prEv = before.data.events.find((e) => e.subject_id === 'S_PR')
    const origSlots = [...prEv.timeslot_ids]

    const avail = await client('POST', `/api/schedules/${schId}/available-slots`, {
      blockId: prEv.event_id,
    })
    const altDest = avail.data.destinations.find((d) => !d.isCurrent)
    assert.ok(altDest)

    const moved = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'move',
      blockId: prEv.event_id,
      timeslotIds: altDest.timeslot_ids,
      roomId: altDest.preferredRoomId,
      requireValid: true,
    })
    assert.equal(moved.status, 200)
    assert.equal(moved.data.canUndo, true)
    assert.equal(moved.data.undoDepth, 1)

    const undone = await client('POST', `/api/schedules/${schId}/undo`)
    assert.equal(undone.status, 200)
    assert.equal(undone.data.undoneAction, 'move')
    assert.equal(undone.data.canUndo, false)
    assert.equal(undone.data.undoDepth, 0)
    const restoredEv = undone.data.events.find((e) => e.subject_id === 'S_PR')
    assert.deepEqual(restoredEv.timeslot_ids, origSlots)

    const emptyUndo = await client('POST', `/api/schedules/${schId}/undo`)
    assert.equal(emptyUndo.status, 400)
    assert.equal(emptyUndo.data.error.code, 'NOTHING_TO_UNDO')

    // 5. Printable HTML timetable export
    const htmlRes = await client('GET', `/api/schedules/${schId}/export?format=html`)
    assert.equal(htmlRes.status, 200)
    assert.ok(htmlRes.headers.get('content-type').includes('text/html'))
    assert.ok(htmlRes.data.includes('ตารางเรียนตามกลุ่มเรียน'))
    assert.ok(htmlRes.data.includes('ตารางสอนตามครูผู้สอน'))
    assert.ok(htmlRes.data.includes('ตารางการใช้ห้องเรียน'))
    assert.ok(htmlRes.data.includes('ผ่านการตรวจสอบ 100%'))

    const groupOnlyHtml = await client('GET', `/api/schedules/${schId}/export?format=html&view=group`)
    assert.equal(groupOnlyHtml.status, 200)
    assert.ok(groupOnlyHtml.data.includes('ตารางเรียนตามกลุ่มเรียน'))
    assert.equal(groupOnlyHtml.data.includes('ตารางการใช้ห้องเรียน'), false)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
