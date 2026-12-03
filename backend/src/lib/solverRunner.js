import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

export function runPythonWorker({ config, scriptName = 'solve.py', payload, timeoutMs = 190000 }) {
  const scriptPath = path.resolve(config.backendRoot, 'worker', scriptName)
  let child = null
  let cancelled = false

  const promise = new Promise((resolve, reject) => {
    if (!fs.existsSync(scriptPath)) {
      return reject(new Error(`Worker script not found: ${scriptPath}`))
    }
    if (!fs.existsSync(config.pythonBin)) {
      return reject(new Error(`Python interpreter not found at PYTHON_BIN=${config.pythonBin}`))
    }

    child = spawn(config.pythonBin, [scriptPath], {
      cwd: path.resolve(config.backendRoot, 'worker'),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    const stdoutChunks = []
    const stderrChunks = []
    let settled = false

    const forceKill = () => {
      if (!child || child.killed) return
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
      setTimeout(() => {
        if (child && child.exitCode === null && !child.killed) {
          try {
            child.kill('SIGKILL')
          } catch {
            // ignore
          }
        }
      }, 500).unref()
    }

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      forceKill()
      reject(new Error(`Solver worker timed out after ${timeoutMs}ms`))
    }, timeoutMs)

    child.stdout.on('data', (chunk) => stdoutChunks.push(chunk))
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk))

    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new Error(`Failed to start Python worker: ${err.message}`))
    })

    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)

      if (cancelled) {
        return reject(Object.assign(new Error('Job cancelled'), { cancelled: true }))
      }

      const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim()
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim()

      if (code !== 0) {
        return reject(
          new Error(`Python worker exited with code ${code}${stderr ? `: ${stderr.slice(0, 600)}` : ''}`)
        )
      }

      try {
        const parsed = JSON.parse(stdout)
        return resolve({ result: parsed, stderr })
      } catch (err) {
        return reject(
          new Error(`Invalid JSON from Python worker: ${err.message}; stderr=${stderr.slice(0, 300)}`)
        )
      }
    })

    child.stdin.on('error', () => {
      // ignore EPIPE if process exits early
    })
    child.stdin.end(JSON.stringify(payload))
  })

  return {
    promise,
    cancel() {
      cancelled = true
      if (child && !child.killed) {
        try {
          child.kill('SIGTERM')
        } catch {
          // ignore
        }
        setTimeout(() => {
          if (child && child.exitCode === null) {
            try {
              child.kill('SIGKILL')
            } catch {
              // ignore
            }
          }
        }, 500).unref()
      }
    },
  }
}
