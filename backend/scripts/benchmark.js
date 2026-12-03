import fs from 'node:fs'
import path from 'node:path'
import { getConfig } from '../src/config.js'
import { TABLE_TYPES, normalizeImportedFiles } from '../src/lib/datasetService.js'
import { normalizeRulesInput } from '../src/lib/rulesCatalog.js'
import { runPythonWorker } from '../src/lib/solverRunner.js'
import { validateScheduleRows } from '../src/lib/validator.js'

const dataDir =
  process.argv[2] ||
  process.env.BENCHMARK_DATA_DIR ||
  'C:\\Users\\IT-Coding-01\\.gemini\\antigravity\\brain\\8f499a35-396b-47ff-aba1-cc74db581a99\\scratch\\packet\\DATA'

if (!fs.existsSync(dataDir)) {
  console.error(`DATA directory not found: ${dataDir}`)
  console.error('Usage: npm run benchmark -- <path-to-DATA-folder>')
  process.exit(1)
}

const config = getConfig()
const files = TABLE_TYPES.map((type) => ({
  type,
  sourceName: `${type}.csv`,
  csvText: fs.readFileSync(path.join(dataDir, `${type}.csv`), 'utf8'),
}))
const { tables } = normalizeImportedFiles(files)

const scenarios = [
  { label: 'Baseline (H1-H8)', codes: [] },
  { label: 'A + B', codes: ['A', 'B'] },
  { label: 'A + C', codes: ['A', 'C'] },
  { label: 'A + D', codes: ['A', 'D'] },
  { label: 'A + E', codes: ['A', 'E'] },
  { label: 'B + C', codes: ['B', 'C'] },
  { label: 'B + D', codes: ['B', 'D'] },
  { label: 'B + E', codes: ['B', 'E'] },
  { label: 'C + D', codes: ['C', 'D'] },
  { label: 'C + E', codes: ['C', 'E'] },
  { label: 'D + E', codes: ['D', 'E'] },
  { label: 'All (A+B+C+D+E)', codes: ['A', 'B', 'C', 'D', 'E'] },
]

console.log('| Scenario | CP-SAT Status | CP-SAT Time (ms) | CP-SAT Valid | Greedy Status | Greedy Time (ms) | Greedy Periods | Greedy Violations |')
console.log('|---|---|---:|---|---|---:|---:|---:|')

let allCpSatValid = true

for (const sc of scenarios) {
  const { rulesMap } = normalizeRulesInput(sc.codes)

  const cpRes = await runPythonWorker({
    config,
    scriptName: 'solve.py',
    payload: {
      tables,
      decisions: { advisorMap: {}, shared: {} },
      rules: rulesMap,
      options: { seed: 1, timeLimitSec: 30, workers: 4 },
    },
  }).promise
  const cpVal = validateScheduleRows({
    tables,
    decisions: {},
    rulesMap,
    rows: cpRes.result.rows || [],
  })

  const grRes = await runPythonWorker({
    config,
    scriptName: 'baseline.py',
    payload: {
      tables,
      decisions: { advisorMap: {}, shared: {} },
      rules: rulesMap,
      options: { seed: 1 },
    },
  }).promise
  const grVal = validateScheduleRows({
    tables,
    decisions: {},
    rulesMap,
    rows: grRes.result.rows || [],
  })

  if (!cpVal.valid) allCpSatValid = false

  console.log(
    `| ${sc.label} | ${cpRes.result.status} | ${cpRes.result.elapsedMs} | ${cpVal.valid ? 'PASS (0)' : `FAIL (${cpVal.totalViolations})`} | ${grRes.result.status} | ${grRes.result.elapsedMs} | ${grRes.result.scheduledPeriods}/${grVal.expectedPeriods} | ${grVal.totalViolations} |`
  )
}

if (!allCpSatValid) {
  console.error('One or more CP-SAT scenarios failed independent validation!')
  process.exit(1)
}
