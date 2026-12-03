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

  function cookieHeader() {
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  return async function req(method, urlPath, body) {
    const headers = {}
    const ck = cookieHeader()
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
      // keep raw text (e.g. CSV)
    }
    return { status: res.status, data, headers: res.headers }
  }
}

function makeMinimalCleanFiles() {
  return [
    {
      type: 'teacher',
      sourceName: 'teacher.csv',
      headers: ['teacher_id', 'teacher_name', 'role'],
      rows: [
        { teacher_id: 'NT01', teacher_name: 'Teacher 1', role: 'Leader' },
        { teacher_id: 'NT02', teacher_name: 'Teacher 2', role: 'Teacher' },
      ],
    },
    {
      type: 'room',
      sourceName: 'room.csv',
      headers: ['room_id', 'room_name', 'room_type', 'capacity'],
      rows: [
        { room_id: 'NR01', room_name: 'Theory 1', room_type: 'Theory', capacity: '30' },
        { room_id: 'NL01', room_name: 'Lab 1', room_type: 'Lab', capacity: '35' },
      ],
    },
    {
      type: 'student_group',
      sourceName: 'student_group.csv',
      headers: ['group_id', 'group_name', 'student_count', 'advisor'],
      rows: [
        { group_id: 'NG01', group_name: 'Group 1', student_count: '28', advisor: 'NT01' },
      ],
    },
    {
      type: 'subject',
      sourceName: 'subject.csv',
      headers: ['subject_id', 'subject_name', 'theory', 'practice', 'credit'],
      rows: [
        { subject_id: '30000-1101', subject_name: 'Thai', theory: '2', practice: '0', credit: '2' },
        { subject_id: 'HR01', subject_name: 'Homeroom', theory: '1', practice: '0', credit: '0' },
      ],
    },
    {
      type: 'teach',
      sourceName: 'teach.csv',
      headers: ['teacher_id', 'subject_id'],
      rows: [
        { teacher_id: 'NT02', subject_id: '30000-1101' },
        { teacher_id: 'NT01', subject_id: 'HR01' },
      ],
    },
    {
      type: 'register',
      sourceName: 'register.csv',
      headers: ['group_id', 'subject_id'],
      rows: [
        { group_id: 'NG01', subject_id: '30000-1101' },
        { group_id: 'NG01', subject_id: 'HR01' },
      ],
    },
    {
      type: 'timeslot',
      sourceName: 'timeslot.csv',
      headers: ['timeslot_id', 'day', 'period', 'start', 'end'],
      rows: [
        { timeslot_id: '1', day: 'Mon', period: '1', start: '08:00', end: '09:00' },
        { timeslot_id: '2', day: 'Mon', period: '2', start: '09:00', end: '10:00' },
        { timeslot_id: '3', day: 'Mon', period: '3', start: '10:00', end: '11:00' },
        { timeslot_id: '5', day: 'Mon', period: '5', start: '12:00', end: '13:00' },
      ],
    },
  ]
}

test('Auth lifecycle + two-account dataset ownership isolation', async () => {
  const app = createApp({ dbAdapter: 'memory' })
  const server = app.listen(0)
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const alice = createClient(baseUrl)
    const bob = createClient(baseUrl)

    // Unauthenticated /me returns 401
    const unauth = await alice('GET', '/api/auth/me')
    assert.equal(unauth.status, 401)
    assert.equal(unauth.data.error.code, 'UNAUTHORIZED')

    // Register Alice & Bob
    const regA = await alice('POST', '/api/auth/register', {
      name: 'Alice',
      email: 'alice@example.com',
      password: 'password123',
    })
    assert.equal(regA.status, 201)
    assert.equal(regA.data.user.email, 'alice@example.com')

    const regB = await bob('POST', '/api/auth/register', {
      name: 'Bob',
      email: 'bob@example.com',
      password: 'password123',
    })
    assert.equal(regB.status, 201)

    // Refresh works for Alice
    const refreshed = await alice('POST', '/api/auth/refresh')
    assert.equal(refreshed.status, 200)
    assert.equal(refreshed.data.user.email, 'alice@example.com')

    // Alice imports & saves a dataset
    const imp = await alice('POST', '/api/datasets/import', {
      name: 'Alice Clean Set',
      files: makeMinimalCleanFiles(),
    })
    assert.equal(imp.status, 201)
    assert.equal(imp.data.valid, true)
    assert.equal(imp.data.counts.totalPeriods, 3)

    const dsId = imp.data.datasetId
    const saved = await alice('POST', `/api/datasets/${dsId}/save`, { name: 'Saved A' })
    assert.equal(saved.status, 200)
    assert.equal(saved.data.saved, true)

    // Alice can read; Bob is rejected with 403
    const aliceRead = await alice('GET', `/api/datasets/${dsId}`)
    assert.equal(aliceRead.status, 200)

    const bobRead = await bob('GET', `/api/datasets/${dsId}`)
    assert.equal(bobRead.status, 403)
    assert.equal(bobRead.data.error.code, 'FORBIDDEN')

    const bobList = await bob('GET', '/api/datasets')
    assert.equal(bobList.status, 200)
    assert.equal(bobList.data.datasets.length, 0)

    // Logout revokes refresh
    const out = await alice('POST', '/api/auth/logout')
    assert.equal(out.status, 200)
    const meAfterLogout = await alice('GET', '/api/auth/me')
    assert.equal(meAfterLogout.status, 401)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('Preview, dirty fixture cleansing suggestions, version conflict, and CSV exports', async () => {
  const app = createApp({ dbAdapter: 'memory' })
  const server = app.listen(0)
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const client = createClient(baseUrl)

    // Rules catalog & templates
    const rulesRes = await client('GET', '/api/rules')
    assert.equal(rulesRes.status, 200)
    assert.equal(rulesRes.data.mandatory.length, 8)
    assert.equal(rulesRes.data.optional.length, 5)

    const tplRes = await client('GET', '/api/datasets/templates')
    assert.equal(tplRes.status, 200)
    assert.equal(tplRes.data.tableTypes.length, 7)

    await client('POST', '/api/auth/register', {
      name: 'Tester',
      email: 'tester@example.com',
      password: 'password123',
    })

    const dirtyFiles = makeMinimalCleanFiles()
    // Introduce trailing whitespace, decimal integer "30.0", enum casing "leader", and duplicate teach row
    dirtyFiles[0].rows[0].role = 'leader'
    dirtyFiles[1].rows[0].room_type = 'Theory '
    dirtyFiles[1].rows[0].capacity = '30.0'
    dirtyFiles[4].rows.push({ teacher_id: 'NT02', subject_id: '30000-1101' })

    // Preview does NOT persist
    const preview = await client('POST', '/api/datasets/import', {
      mode: 'preview',
      files: dirtyFiles,
    })
    assert.equal(preview.status, 200)
    assert.equal(preview.data.mode, 'preview')
    assert.ok(preview.data.suggestions.length >= 4)
    assert.equal(preview.data.blockingCount, 1) // duplicate teach key

    const listBefore = await client('GET', '/api/datasets')
    assert.equal(listBefore.data.datasets.length, 0)

    // Commit dirty dataset
    const commit = await client('POST', '/api/datasets/import', { files: dirtyFiles })
    assert.equal(commit.status, 201)
    const dsId = commit.data.datasetId
    const sugIds = commit.data.suggestions.map((s) => s.id)

    // Stale version conflict returns 409
    const stale = await client('POST', `/api/datasets/${dsId}/suggestions/apply`, {
      datasetVersion: 99,
      suggestionIds: sugIds,
    })
    assert.equal(stale.status, 409)
    assert.equal(stale.data.error.code, 'VERSION_CONFLICT')

    // Apply all suggestions
    const applied = await client('POST', `/api/datasets/${dsId}/suggestions/apply`, {
      datasetVersion: 1,
      suggestionIds: sugIds,
    })
    assert.equal(applied.status, 200)
    assert.equal(applied.data.version, 2)
    assert.equal(applied.data.valid, true)
    assert.equal(applied.data.blockingCount, 0)
    assert.equal(applied.data.outstandingCount, 0)

    // Cleaning log CSV matches CLEANSING_LOG_TEMPLATE.csv header
    const logCsv = await client('GET', `/api/datasets/${dsId}/cleaning-log?format=csv`)
    assert.equal(logCsv.status, 200)
    assert.ok(
      logCsv.data.includes('file,row_or_id,field,original_value,corrected_value,reason,committee_confirmation')
    )

    // Cleaned room CSV has fixed capacity=30 and room_type=Theory
    const roomCsv = await client('GET', `/api/datasets/${dsId}/cleaned/room?format=csv`)
    assert.equal(roomCsv.status, 200)
    assert.ok(roomCsv.data.includes('NR01,Theory 1,Theory,30'))
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('Import real AI60-03 DATA/*.csv files when present', async (t) => {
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
      name: 'Judge',
      email: 'judge@example.com',
      password: 'password123',
    })

    const types = ['teacher', 'room', 'student_group', 'teach', 'timeslot', 'register', 'subject']
    const files = types.map((type) => ({
      type,
      sourceName: `${type}.csv`,
      csvText: fs.readFileSync(path.join(dataDir, `${type}.csv`), 'utf8'),
    }))

    const res = await client('POST', '/api/datasets/import', {
      name: 'AI60-03 Official Dataset',
      files,
    })

    assert.equal(res.status, 201)
    assert.equal(res.data.valid, true)
    assert.equal(res.data.blockingCount, 0)
    assert.equal(res.data.warningCount, 0)
    assert.equal(res.data.counts.teacher, 28)
    assert.equal(res.data.counts.room, 15)
    assert.equal(res.data.counts.student_group, 10)
    assert.equal(res.data.counts.teach, 74)
    assert.equal(res.data.counts.timeslot, 50)
    assert.equal(res.data.counts.register, 120)
    assert.equal(res.data.counts.subject, 20)
    assert.equal(res.data.counts.totalPeriods, 270)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
