import { seed } from './demo.js'
import { check, mutate, runRequest, view } from './domain.js'
export { dueFor, flagged, sections, summarize } from './domain.js'

const key = 'labbench.sample.v1'
let current
let local = false

// Which assignment, attempt or problem is open. The campus API sends only
// those in full and everything else as a summary.
const scope = {}
export function look(next) {
  const changed = Object.keys(next).some(k => scope[k] !== next[k])
  Object.assign(scope, next)
  return changed
}

let lastInput = Date.now()
if (typeof window !== 'undefined') for (const type of ['pointerdown', 'pointermove', 'keydown', 'scroll']) {
  window.addEventListener(type, () => { lastInput = Date.now() }, { capture:true, passive:true })
}

const upsert = (list, changes) => {
  const byId = new Map(changes.map(item => [item.id, item]))
  const merged = list.map(item => byId.has(item.id) ? { ...item, ...byId.get(item.id) } : item)
  return [...merged, ...changes.filter(item => !list.some(x => x.id === item.id))]
}
function merge(previous, { patch, result }) {
  return { ...previous, etag:undefined, result, attempts:upsert(previous.attempts, patch.attempts),
    problems:upsert(previous.problems, patch.problems.map(p => ({ partial:false, locked:false, ...p }))) }
}

async function request(action, payload) {
  const response = await fetch('/api?action=' + encodeURIComponent(action), {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload),
    credentials: 'same-origin', cache: 'no-store', keepalive: action === 'event'
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Lab service unavailable.')
  return data
}

function runDemo(code, tests) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../runner/worker.js', import.meta.url), {type:'module'})
    const finish = (outputs, error) => {
      clearTimeout(timer)
      worker.terminate()
      if (error) reject(new Error(error))
      else resolve(outputs)
    }
    const timer = setTimeout(() => finish(null, 'Runner timed out. Check your loops and try again.'), 10000)
    worker.onmessage = ({data}) => finish(data.outputs, data.error)
    worker.onerror = () => finish(null, 'The JavaScript runner failed to load. Reload and try again.')
    worker.postMessage({code, tests})
  })
}

// Browser storage is opt-in from the API, never a fallback on network errors.
async function sample(action, data) {
  const previous = localStorage.getItem(key)
  const db = previous ? JSON.parse(previous) : {store: seed(), id:'student'}
  const {store} = db
  if (action === 'login') {
    check(store.users.some(u => u.id === data.id), 'Unknown sample account.')
    db.id = data.id
  }
  if (action === 'logout') db.id = null
  const ctx = { me: store.users.find(u => u.id === db.id) || null, mode:'demo', now: Date.now(), examReady:true }
  let result
  if (!['state','login','logout'].includes(action)) {
    let outputs
    if (action === 'run' || action === 'submit') {
      const { problem, code } = runRequest(store, ctx, data)
      outputs = await runDemo(code, problem.tests)
      ctx.now = Date.now()
    }
    result = mutate(store, ctx, action, data, outputs).result
  }
  if (!previous || action !== 'state') localStorage.setItem(key, JSON.stringify(db))
  return { ...view(store, ctx), result }
}

async function call(action, data) {
  if (!current) {
    const response = await request('state', { scope, active:true })
    local = response.local === true
    if (!local) {
      current = response
      if (action === 'state') return current
    }
  }
  if (local) return navigator.locks ? navigator.locks.request(key, () => sample(action, data)) : sample(action, data)
  if (current.mode === 'demo' && (action === 'run' || action === 'submit')) {
    const task = current.assignments.find(a => a.id === data.assignmentId)
    const problem = current.problems.find(p => p.id === task?.problemId)
    check(problem && !problem.locked, 'Open a task before running it.')
    const code = data.code
    data = { ...data, outputs: await runDemo(code, problem.tests) }
  }
  const active = Date.now() - lastInput < 60000
  const next = await request(action, { ...data, scope, ...(action === 'state' && { active, etag:current.etag }) })
  if (next.unchanged) return current
  return next.patch ? merge(current, next) : next
}

// Account management and password changes do not replace the lab state.
export function account(action, data = {}) {
  const result = pending.then(() => request(action, data))
  pending = result.catch(() => {})
  return result
}

// Serialise events and saves so older API responses cannot restore an earlier draft.
let pending = Promise.resolve()
export function api(action, data = {}) {
  const execute = async () => {
    const next = await call(action, data)
    if (next.local) { current = undefined; throw new Error('Lab storage changed. Reload the page.') }
    current = next
    return next
  }
  const result = pending.then(execute)
  pending = result.catch(() => {})
  return result
}
