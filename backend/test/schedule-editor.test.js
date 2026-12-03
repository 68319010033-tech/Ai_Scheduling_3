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
  return async function req(method, urlPath, body) {
    const headers = {}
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
    return { status: res.status, data }
  }
}

async function pollJob(client, jobId) {
  for (let i = 0; i < 100; i++) {
    const res = await client('GET', `/api/solve-jobs/${jobId}`)
    if (['succeeded', 'failed', 'cancelled'].includes(res.data.status)) return res.data
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error('Timed out waiting for solve job')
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
        { teacher_id: 'NT03', teacher_name: 'Teacher 3', role: 'Teacher' },
      ],
    },
    {
      type: 'room',
      headers: ['room_id', 'room_name', 'room_type', 'capacity'],
      rows: [
        { room_id: 'NR01', room_name: 'Theory 1', room_type: 'Theory', capacity: '35' },
        { room_id: 'NR02', room_name: 'Theory 2', room_type: 'Theory', capacity: '35' },
        { room_id: 'NL01', room_name: 'Lab 1', room_type: 'Lab', capacity: '35' },
        { room_id: 'NL02', room_name: 'Lab 2', room_type: 'Lab', capacity: '35' },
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
        { subject_id: 'S_TH1', subject_name: 'Theory A', theory: '2', practice: '0', credit: '2' },
        { subject_id: 'S_TH2', subject_name: 'Theory B', theory: '2', practice: '0', credit: '2' },
        { subject_id: 'S_PR1', subject_name: 'Practice A', theory: '1', practice: '2', credit: '2' },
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
        { teacher_id: 'NT02', subject_id: 'S_TH1' },
        { teacher_id: 'NT03', subject_id: 'S_TH2' },
        { teacher_id: 'NT02', subject_id: 'S_PR1' },
      ],
    },
    {
      type: 'register',
      headers: ['group_id', 'subject_id'],
      rows: [
        { group_id: 'NG01', subject_id: 'S_TH1' },
        { group_id: 'NG01', subject_id: 'S_TH2' },
        { group_id: 'NG01', subject_id: 'S_PR1' },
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

test('available-slots green guarantee, move (dryRun & commit), swap, split, merge (incl. P4->P6), and delete', async () => {
  const app = createApp({ dbAdapter: 'memory' })
  const server = app.listen(0)
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const client = createClient(baseUrl)
    await client('POST', '/api/auth/register', {
      name: 'Editor',
      email: 'editor@example.com',
      password: 'password123',
    })

    const imp = await client('POST', '/api/datasets/import', { files: makeFixture() })
    assert.equal(imp.status, 201)

    const job = await client('POST', '/api/solve-jobs', {
      datasetId: imp.data.datasetId,
      datasetVersion: 1,
      rules: ['A', 'B', 'C', 'D', 'E'],
      seed: 1,
    })
    assert.equal(job.status, 202)
    const done = await pollJob(client, job.data.jobId)
    assert.equal(done.status, 'succeeded')
    const schId = done.scheduleId

    const initial = await client('GET', `/api/schedules/${schId}`)
    assert.equal(initial.status, 200)
    const events = initial.data.events

    const hrEv = events.find((e) => e.subject_id === 'HR01')
    const actEv = events.find((e) => e.subject_id === 'ACT01')
    const prEv = events.find((e) => e.subject_id === 'S_PR1')
    const th1Ev = events.find((e) => e.subject_id === 'S_TH1')
    const th2Ev = events.find((e) => e.subject_id === 'S_TH2')
    assert.ok(hrEv && actEv && prEv && th1Ev && th2Ev)

    // 1. Rule B check: Leader NT01 (HR01) must NEVER be offered Tue P8
    const hrAvail = await client('POST', `/api/schedules/${schId}/available-slots`, {
      blockId: hrEv.event_id,
    })
    assert.equal(hrAvail.status, 200)
    assert.ok(hrAvail.data.destinations.length > 0)
    assert.equal(
      hrAvail.data.destinations.some((d) => d.day === 'Tue' && d.periods.includes(8)),
      false
    )

    // 2. Rule D check: ACT01 only offers Wed P8-P9
    const actAvail = await client('POST', `/api/schedules/${schId}/available-slots`, {
      blockId: actEv.event_id,
    })
    assert.equal(actAvail.status, 200)
    assert.equal(actAvail.data.destinations.length, 1)
    assert.equal(actAvail.data.destinations[0].day, 'Wed')
    assert.deepEqual(actAvail.data.destinations[0].periods, [8, 9])

    // 3. Green-destination guarantee for 3-period practice block (S_PR1, Lab room required by Rule A)
    const prAvail = await client('POST', `/api/schedules/${schId}/available-slots`, {
      blockId: prEv.event_id,
    })
    assert.equal(prAvail.status, 200)
    const otherDest = prAvail.data.destinations.find((d) => !d.isCurrent)
    assert.ok(otherDest, 'Expected at least one non-current green destination for S_PR1')
    assert.ok(otherDest.availableRooms.every((r) => r.room_type === 'Lab'))

    // Dry-run move previews valid result without mutating saved schedule
    const dryMove = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'move',
      blockId: prEv.event_id,
      timeslotIds: otherDest.timeslot_ids,
      roomId: otherDest.preferredRoomId,
      dryRun: true,
      requireValid: true,
    })
    assert.equal(dryMove.status, 200)
    assert.equal(dryMove.data.dryRun, true)
    assert.equal(dryMove.data.applied, false)
    assert.equal(dryMove.data.valid, true)

    // Commit move with requireValid:true
    const realMove = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'move',
      blockId: prEv.event_id,
      timeslotIds: otherDest.timeslot_ids,
      roomId: otherDest.preferredRoomId,
      requireValid: true,
    })
    assert.equal(realMove.status, 200)
    assert.equal(realMove.data.applied, true)
    assert.equal(realMove.data.valid, true)

    // 4. Invalid move (wrong room type Theory NR01 for Lab subject S_PR1) rejected with 422 when requireValid:true
    const badRoomMove = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'move',
      blockId: prEv.event_id,
      timeslotIds: otherDest.timeslot_ids,
      roomId: 'NR01',
      requireValid: true,
    })
    assert.equal(badRoomMove.status, 422)
    assert.equal(badRoomMove.data.error.code, 'SCHEDULE_EDIT_INVALID')

    // 5. Swap two 2-period Theory blocks (S_TH1 and S_TH2)
    const swapRes = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'swap',
      blockIdA: th1Ev.event_id,
      blockIdB: th2Ev.event_id,
      requireValid: true,
    })
    assert.equal(swapRes.status, 200)
    assert.equal(swapRes.data.valid, true)

    // 6. Split S_TH1 (length 2 -> 1 + 1), then merge back!
    const splitRes = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'split',
      blockId: th1Ev.event_id,
      splitAt: 1,
      requireValid: true,
    })
    assert.equal(splitRes.status, 200)
    assert.equal(splitRes.data.valid, true)
    const splitParts = splitRes.data.events.filter((e) => e.subject_id === 'S_TH1')
    assert.equal(splitParts.length, 2)

    const mergeRes = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'merge',
      blockIdA: splitParts[0].event_id,
      blockIdB: splitParts[1].event_id,
      requireValid: true,
    })
    assert.equal(mergeRes.status, 200)
    assert.equal(mergeRes.data.valid, true)
    assert.equal(mergeRes.data.events.filter((e) => e.subject_id === 'S_TH1').length, 1)

    // 7. Split S_TH1 again, move parts to Mon P4 (id 4) & Mon P6 (id 6) if free, or test P4->P6 merge bridge
    const curEvents = mergeRes.data.events
    const mergedTh1 = curEvents.find((e) => e.subject_id === 'S_TH1')
    const split2 = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'split',
      blockId: mergedTh1.event_id,
      splitAt: 1,
      requireValid: true,
    })
    const [pA, pB] = split2.data.events.filter((e) => e.subject_id === 'S_TH1')
    // Move pA to Wed P4 (timeslot 24) and pB to Wed P6 (timeslot 26) without requireValid in case another block occupies it
    await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'move',
      blockId: pA.event_id,
      timeslotIds: ['24'],
      roomId: 'NR01',
    })
    await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'move',
      blockId: pB.event_id,
      timeslotIds: ['26'],
      roomId: 'NR02',
    })
    const bridgeMerge = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'merge',
      blockIds: [pA.event_id, pB.event_id],
    })
    assert.equal(bridgeMerge.status, 200)
    const bridged = bridgeMerge.data.events.find((e) => e.subject_id === 'S_TH1')
    assert.deepEqual(bridged.periods, [4, 6])
    assert.equal(bridged.room_id, 'NR01') // adopts first block's room

    // 8. Delete with requireValid:true rejected (H1 incomplete workload), dryRun with requireValid:false reports violation
    const delStrict = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'delete',
      blockId: bridged.event_id,
      requireValid: true,
    })
    assert.equal(delStrict.status, 422)

    const delPreview = await client('POST', `/api/schedules/${schId}/edit`, {
      action: 'delete',
      blockId: bridged.event_id,
      dryRun: true,
      requireValid: false,
    })
    assert.equal(delPreview.status, 200)
    assert.equal(delPreview.data.valid, false)
    assert.ok(delPreview.data.validation.rules.some((r) => r.code === 'H1' && !r.passed))
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
