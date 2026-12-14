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
      // raw CSV / HTML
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
    await new Promise((r) => setTimeout(r, 80))
  }
  throw new Error('Timed out waiting for solve job')
}

test('Public sample files guide modal, advisor filtering/exports, and manual custom constraints', async () => {
  const app = createApp({
    dbAdapter: 'memory',
    jwtAccessSecret: 'test-access-secret',
    jwtRefreshSecret: 'test-refresh-secret',
    maxConcurrentSolves: 1,
    solverTimeLimitSec: 20,
    solverWorkers: 2,
  })
  const server = app.listen(0)
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`
  const client = createClient(baseUrl)

  try {
    // 1. Public guide templates & complete solvable sample pack (no auth required)
    const tplRes = await client('GET', '/api/datasets/templates')
    assert.equal(tplRes.status, 200)
    assert.equal(tplRes.data.tableTypes.length, 7)
    assert.ok(tplRes.data.templates.student_group.titleTh)
    assert.ok(tplRes.data.templates.student_group.columnGuides.length >= 4)
    assert.equal(
      tplRes.data.templates.student_group.sampleDownloadUrl,
      '/api/datasets/samples?type=student_group&format=csv'
    )

    const samplePackRes = await client('GET', '/api/datasets/samples')
    assert.equal(samplePackRes.status, 200)
    assert.equal(samplePackRes.data.files.length, 7)

    const sampleCsvRes = await client('GET', '/api/datasets/samples?type=teacher&format=csv')
    assert.equal(sampleCsvRes.status, 200)
    assert.match(sampleCsvRes.headers.get('content-type') || '', /text\/csv/i)
    assert.match(String(sampleCsvRes.data), /teacher_id,teacher_name,role/)
    assert.match(String(sampleCsvRes.data), /NT01/)

    // Verify rules endpoint exposes customConstraintTypes & seedOptions metadata
    const rulesRes = await client('GET', '/api/rules')
    assert.equal(rulesRes.status, 200)
    assert.equal(rulesRes.data.customConstraintTypes.length, 5)
    assert.equal(rulesRes.data.seedOptions.defaultSeed, 1)
    assert.equal(rulesRes.data.seedOptions.maxSeed, 2147483647)
    assert.equal(rulesRes.data.seedOptions.supportsRandom, true)

    // Register & import the 7 sample files returned by /api/datasets/samples
    const reg = await client('POST', '/api/auth/register', {
      email: 'advisor_test@example.com',
      password: 'Password123!',
      name: 'Advisor Tester',
    })
    assert.equal(reg.status, 201)

    const importFiles = samplePackRes.data.files.map((f) => ({
      type: f.type,
      sourceName: f.fileName,
      csvText: f.csv,
    }))
    const imp = await client('POST', '/api/datasets/import', {
      name: 'Guide Sample Dataset',
      files: importFiles,
    })
    assert.equal(imp.status, 201)
    assert.equal(imp.data.valid, true)
    assert.equal(imp.data.blockingCount, 0)
    const datasetId = imp.data.datasetId

    // 2. Advisor filter on dataset groups
    const dsDetail = await client('GET', `/api/datasets/${datasetId}`)
    assert.equal(dsDetail.status, 200)
    assert.equal(dsDetail.data.advisors.length, 2)
    assert.equal(dsDetail.data.advisors[0].teacher_id, 'NT01')

    const grpByAdv = await client('GET', `/api/datasets/${datasetId}/groups?advisorId=NT01`)
    assert.equal(grpByAdv.status, 200)
    assert.equal(grpByAdv.data.groups.length, 1)
    assert.equal(grpByAdv.data.groups[0].group_id, 'NG01')
    assert.equal(grpByAdv.data.groups[0].advisor_name, 'ครูสมชาย ใจดี')

    // 3. Manual custom constraints CRUD on dataset
    const addC1 = await client('POST', `/api/datasets/${datasetId}/constraints`, {
      type: 'teacher_unavailable',
      params: { teacherId: 'NT01', day: 'Mon', periods: [1, 2] },
    })
    assert.equal(addC1.status, 201)
    const c1Id = addC1.data.constraint.id

    const addC2 = await client('POST', `/api/datasets/${datasetId}/constraints`, {
      type: 'room_unavailable',
      params: { roomId: 'NR01', day: 'Mon', periods: [1, 2, 3, 4] },
    })
    assert.equal(addC2.status, 201)

    const addC3 = await client('POST', `/api/datasets/${datasetId}/constraints`, {
      type: 'group_unavailable',
      params: { groupId: 'NG01', day: 'Fri', periods: [6, 7, 8, 9, 10] },
    })
    assert.equal(addC3.status, 201)

    const addC4 = await client('POST', `/api/datasets/${datasetId}/constraints`, {
      type: 'pin_slot',
      params: { subjectId: '30000-1101', groupId: 'NG01', day: 'Tue', startPeriod: 1 },
    })
    assert.equal(addC4.status, 201)

    const addC5 = await client('POST', `/api/datasets/${datasetId}/constraints`, {
      type: 'max_periods_per_day',
      params: { targetType: 'group', targetId: 'NG02', maxPeriods: 6 },
    })
    assert.equal(addC5.status, 201)

    const addTemp = await client('POST', `/api/datasets/${datasetId}/constraints`, {
      type: 'teacher_unavailable',
      params: { teacherId: 'NT02', day: 'Thu', periods: [1] },
    })
    assert.equal(addTemp.status, 201)

    // Toggle + delete temp constraint
    const updTemp = await client(
      'PUT',
      `/api/datasets/${datasetId}/constraints/${addTemp.data.constraint.id}`,
      { enabled: false }
    )
    assert.equal(updTemp.status, 200)
    assert.equal(updTemp.data.constraint.enabled, false)

    const delTemp = await client(
      'DELETE',
      `/api/datasets/${datasetId}/constraints/${addTemp.data.constraint.id}`
    )
    assert.equal(delTemp.status, 200)
    assert.equal(delTemp.data.customConstraints.length, 5)
    assert.ok(c1Id)

    // 4. Solve sample dataset with ALL rules A-E + all 5 custom manual constraints!
    const jobRes = await client('POST', '/api/solve-jobs', {
      datasetId,
      rules: ['A', 'B', 'C', 'D', 'E'],
      seed: 1,
    })
    assert.equal(jobRes.status, 202)
    assert.equal(jobRes.data.customConstraints.length, 5)

    const finished = await pollJob(client, jobRes.data.jobId)
    assert.equal(finished.status, 'succeeded')
    assert.equal(finished.validationValid, true)
    assert.equal(finished.totalViolations, 0)
    const scheduleId = finished.scheduleId

    // Verify full schedule satisfies every custom constraint + exposes advisor metadata
    const fullSch = await client('GET', `/api/schedules/${scheduleId}`)
    assert.equal(fullSch.status, 200)
    assert.equal(fullSch.data.lookups.advisors.length, 2)
    const customRule = fullSch.data.validation.rules.find((r) => r.code === 'CUSTOM')
    assert.ok(customRule)
    assert.equal(customRule.passed, true)
    assert.equal(customRule.violations, 0)

    const rows = fullSch.data.rows
    // Verify C1: NT01 never Mon P1-P2
    assert.equal(
      rows.filter((r) => r.teacher_id === 'NT01' && r.day === 'Mon' && [1, 2].includes(r.period))
        .length,
      0
    )
    // Verify C2: NR01 never Mon P1-P4
    assert.equal(
      rows.filter(
        (r) => r.room_id === 'NR01' && r.day === 'Mon' && [1, 2, 3, 4].includes(r.period)
      ).length,
      0
    )
    // Verify C3: NG01 never Fri P6-P10
    assert.equal(
      rows.filter((r) => r.group_id === 'NG01' && r.day === 'Fri' && r.period >= 6).length,
      0
    )
    // Verify C4: NG01 30000-1101 pinned to Tue P1-P2
    const pinnedRows = rows.filter(
      (r) => r.group_id === 'NG01' && r.subject_id === '30000-1101'
    )
    assert.equal(pinnedRows.length, 2)
    assert.ok(pinnedRows.every((r) => r.day === 'Tue'))
    assert.deepEqual(
      pinnedRows.map((r) => r.period).sort((a, b) => a - b),
      [1, 2]
    )
    // Verify C5: NG02 <= 6 periods/day
    const ng02ByDay = new Map()
    for (const r of rows.filter((x) => x.group_id === 'NG02')) {
      ng02ByDay.set(r.day, (ng02ByDay.get(r.day) || 0) + 1)
    }
    for (const cnt of ng02ByDay.values()) {
      assert.ok(cnt <= 6, `Expected NG02 daily count <= 6, got ${cnt}`)
    }

    // Verify manual schedule editor respects custom constraints (cannot move pinned block off Tue P1)
    const pinnedEvent = fullSch.data.events.find(
      (ev) => ev.group_id === 'NG01' && ev.subject_id === '30000-1101'
    )
    assert.ok(pinnedEvent)
    const availPinned = await client('POST', `/api/schedules/${scheduleId}/available-slots`, {
      blockId: pinnedEvent.event_id,
    })
    assert.equal(availPinned.status, 200)
    assert.ok(
      availPinned.data.destinations.every((d) => d.day === 'Tue' && d.periods[0] === 1),
      'Pinned subject should only allow Tue P1 destinations'
    )

    // 5. Advisor filter on GET /api/schedules/:id
    const advSch = await client('GET', `/api/schedules/${scheduleId}?advisorId=NT02`)
    assert.equal(advSch.status, 200)
    assert.equal(advSch.data.activeFilter.advisorId, 'NT02')
    assert.deepEqual(advSch.data.activeFilter.matchedGroupIds, ['NG02'])
    assert.ok(advSch.data.rows.length > 0)
    assert.ok(advSch.data.rows.every((r) => r.group_id === 'NG02' && r.advisor_id === 'NT02'))
    assert.ok(advSch.data.rows.every((r) => r.advisor_name === 'ครูสมหญิง พัฒนา'))

    // 6. Exports show advisor + support advisor filter
    // 6a. Default CSV keeps strict 5-column AI60-03 header
    const csvDefault = await client('GET', `/api/schedules/${scheduleId}/export?format=csv`)
    assert.equal(csvDefault.status, 200)
    assert.equal(
      String(csvDefault.data).split(/\r?\n/)[0],
      'group_id,timeslot_id,subject_id,teacher_id,room_id'
    )

    // 6b. Filtered CSV with advisor columns opt-in
    const csvAdv = await client(
      'GET',
      `/api/schedules/${scheduleId}/export?format=csv&advisorId=NT01&includeAdvisor=1`
    )
    assert.equal(csvAdv.status, 200)
    const csvAdvLines = String(csvAdv.data).replace(/^\uFEFF/, '').trim().split(/\r?\n/)
    assert.equal(
      csvAdvLines[0],
      'group_id,timeslot_id,subject_id,teacher_id,room_id,advisor_id,advisor_name'
    )
    assert.ok(csvAdvLines.slice(1).every((line) => line.startsWith('NG01,') && line.includes('NT01,ครูสมชาย ใจดี')))

    // 6c. Report JSON shows advisors[] & groups[] with advisor_name
    const repRes = await client(
      'GET',
      `/api/schedules/${scheduleId}/export?format=report&advisorId=NT01`
    )
    assert.equal(repRes.status, 200)
    assert.equal(repRes.data.activeFilter.advisorId, 'NT01')
    assert.equal(repRes.data.advisors.length, 2)
    assert.equal(repRes.data.customConstraints.length, 5)

    // 6d. HTML export shows advisor name, seed, supports view=advisor and advisorId filter
    const htmlAdv = await client(
      'GET',
      `/api/schedules/${scheduleId}/export?format=html&view=advisor&advisorId=NT01`
    )
    assert.equal(htmlAdv.status, 200)
    assert.match(String(htmlAdv.data), /ครูสมชาย ใจดี/)
    assert.match(String(htmlAdv.data), /กรองตามครูที่ปรึกษา/)
    assert.match(String(htmlAdv.data), /Seed:\s*1/)
    assert.doesNotMatch(String(htmlAdv.data), /กลุ่ม NG02/)

    // 7. Custom seed validation & random seed support
    const badSeedNeg = await client('POST', '/api/solve-jobs', { datasetId, rules: [], seed: -5 })
    assert.equal(badSeedNeg.status, 400)
    assert.equal(badSeedNeg.data.error?.code || badSeedNeg.data.code, 'INVALID_SEED')

    const badSeedBig = await client('POST', '/api/solve-jobs', {
      datasetId,
      rules: [],
      seed: 99999999999,
    })
    assert.equal(badSeedBig.status, 400)

    const badSeedStr = await client('POST', '/api/solve-jobs', {
      datasetId,
      rules: [],
      seed: 'not-a-number',
    })
    assert.equal(badSeedStr.status, 400)

    const emptySeedJob = await client('POST', '/api/solve-jobs', { datasetId, rules: [], seed: '' })
    assert.equal(emptySeedJob.status, 202)
    assert.equal(emptySeedJob.data.seed, 1)
    assert.equal(emptySeedJob.data.seedMode, 'fixed')
    await pollJob(client, emptySeedJob.data.jobId)

    const customSeedJob = await client('POST', '/api/solve-jobs', {
      datasetId,
      rules: ['A', 'B'],
      seed: '42',
    })
    assert.equal(customSeedJob.status, 202)
    assert.equal(customSeedJob.data.seed, 42)
    assert.equal(customSeedJob.data.seedMode, 'fixed')
    const customDone = await pollJob(client, customSeedJob.data.jobId)
    assert.equal(customDone.status, 'succeeded')

    const randomSeedJob = await client('POST', '/api/solve-jobs', {
      datasetId,
      rules: ['A', 'B'],
      seed: 'random',
    })
    assert.equal(randomSeedJob.status, 202)
    assert.equal(randomSeedJob.data.seedMode, 'random')
    assert.ok(
      Number.isInteger(randomSeedJob.data.seed) &&
        randomSeedJob.data.seed >= 1 &&
        randomSeedJob.data.seed <= 2147483647
    )
    const randDone = await pollJob(client, randomSeedJob.data.jobId)
    assert.equal(randDone.status, 'succeeded')
    const randSch = await client('GET', `/api/schedules/${randDone.scheduleId}`)
    assert.equal(randSch.data.seed, randomSeedJob.data.seed)
    assert.equal(randSch.data.seedMode, 'random')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
