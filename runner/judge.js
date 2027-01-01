import { setTimeout as pause } from 'node:timers/promises'
import { InputError, check } from '../server/domain.js'
import { privateHost } from '../server/security.js'

const base64 = value => Buffer.from(value).toString('base64')
const decode = value => Buffer.from(value || '', 'base64').toString('utf8')
const defaultIds = { javascript: 63, c: 50, python: 71 }

// A class pressing Run together waits here instead of flooding the runner.
let active = 0
const waiting = []
async function slot(env, work) {
  const limit = Number(env.JUDGE_CONCURRENCY) || 6
  if (active >= limit) {
    check(waiting.length < 200, 'The runner is busy. Your draft is saved. Please retry shortly.', 503)
    await new Promise((resolve, reject) => {
      const entry = { resolve, timer:setTimeout(() => {
        waiting.splice(waiting.indexOf(entry), 1)
        reject(new InputError('The runner is busy. Your draft is saved. Please retry shortly.', 503))
      }, 45000) }
      waiting.push(entry)
    })
  } else active++
  try { return await work() }
  finally {
    const next = waiting.shift()
    if (next) { clearTimeout(next.timer); next.resolve() } // Hands this slot over.
    else active--
  }
}

// The API never interprets student source. A network-isolated Judge0 appliance
// handles one fresh submission per test and returns untrusted text only.
export async function judge(request, env = process.env) {
  return slot(env, () => execute(request, env))
}
async function execute({ problem, code }, env) {
  check(env.JUDGE0_URL, 'The campus runner is not configured.', 503)
  const origin = new URL(env.JUDGE0_URL)
  check(privateHost(origin.hostname) && ['http:', 'https:'].includes(origin.protocol),
    'A private campus runner is required.', 503)
  const headers = { 'Content-Type':'application/json' }
  if (env.JUDGE0_TOKEN) headers['X-Auth-Token'] = env.JUDGE0_TOKEN
  const signal = AbortSignal.timeout(30000)
  async function api(path, body) {
    const url = new URL('/submissions' + path + '?base64_encoded=true', origin)
    const res = await fetch(url, { method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      signal, headers, redirect:'error' })
    if (!res.ok) throw new Error('Judge unavailable')
    return res.json()
  }
  async function run({input}) {
    const source = problem.language === 'javascript' ?
      code + '\n;process.stdout.write(String(solve(require("fs").readFileSync(0, "utf8"))))' : code
    const {token} = await api('/', {
      language_id: Number(env['JUDGE0_' + problem.language.toUpperCase() + '_ID'] || defaultIds[problem.language]),
      source_code: base64(source), stdin: base64(input),
      cpu_time_limit: 2, wall_time_limit: 5, memory_limit: 131072, max_file_size: 64, enable_network: false
    })
    if (typeof token !== 'string' || !/^[a-zA-Z0-9-]+$/.test(token)) throw new Error('Missing token')
    let wait = 100
    while (!signal.aborted) {
      await pause(wait, undefined, {signal})
      wait = Math.min(wait * 2, 800)
      const result = await api('/' + token)
      const status = result.status?.id
      if (!status || status === 13) throw new Error('Judge unavailable')
      if (status < 3) continue
      if (status === 3) return { actual: decode(result.stdout) }
      return { error: (decode(result.compile_output) || decode(result.stderr) || result.status.description).slice(0, 500) }
    }
    throw new Error('Run timeout')
  }
  try { return await Promise.all(problem.tests.map(run)) }
  catch { throw new InputError('Campus runner unavailable. Your work has not been submitted. Retry before the deadline.', 503) }
}
