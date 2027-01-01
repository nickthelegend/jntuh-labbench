import { seed } from '../server/demo.js'
import { check, InputError, mutate, runRequest, view } from '../server/domain.js'
import { accountActions, audit, changePassword, manageAccounts } from '../server/accounts.js'
import { connect, rateLimit, readState, readWork, saveCampus } from '../server/database.js'
import { clientIp, throttle } from '../server/limits.js'
import { authenticate, digest, examReady, publicUser, token, verifyCampus } from '../server/security.js'
import { judge } from '../runner/judge.js'

const reading = action => ['state','login','logout'].includes(action)
const running = action => ['run','submit'].includes(action)
function getToken(req, name) {
  const cookie = (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(name + '='))
  const value = cookie?.slice(name.length + 1)
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null
}
function setToken(res, name, value, age, secure = true) {
  res.setHeader('Set-Cookie', name + '=' + value + '; Path=/; HttpOnly; SameSite=Strict' + (age === undefined ? '' : '; Max-Age=' + age) +
    (secure ? '; Secure' : ''))
}

async function demo(req, res, action, data, env) {
  if (!env.MONGODB_URI) {
    check(action === 'state', 'Use browser storage for the sample.', 409)
    return {local:true}
  }
  const {db} = await connect(env)
  const sample = db.collection('demo')
  const cookie = getToken(req, 'lab_sample')
  let record = cookie && await sample.findOne({_id:digest(cookie), expiresAt:{$gt:new Date()}})
  if (!record) {
    const id = token()
    record = {_id:digest(id), owner:'student', store:seed(), version:1, expiresAt:new Date(Date.now()+7*86400000)}
    await sample.insertOne(record)
    setToken(res, 'lab_sample', id, 7*86400, !!env.VERCEL || req.headers.origin?.startsWith('https://'))
  }
  const {store} = record
  if (action === 'login') {
    check(store.users.some(u => u.id === data.id), 'Unknown demo account.', 401)
    record.owner = data.id
  }
  if (action === 'logout') record.owner = null
  const ctx = { mode:'demo', me:store.users.find(u => u.id === record.owner) || null, now:Date.now(), examReady:true }
  const changes = !reading(action) && mutate(store, ctx, action, data, data.outputs)
  if (action !== 'state') {
    check(Buffer.byteLength(JSON.stringify(store)) < 4000000, 'The sample is full. Use a fresh browser profile.', 409)
    const saved = await sample.updateOne({ _id:record._id, version:record.version },
      {$set:{owner:record.owner,store}, $inc:{version:1}})
    check(saved.matchedCount, 'Demo changed in another tab. Refresh and retry.', 409)
  }
  return {...view(store,ctx), result:changes.result}
}

const sessionHours = 8
const idleMinutes = 45
const judging = new Set()

// Re-reads and re-applies on a version conflict, so a comment or a second tab
// arriving while the runner works cannot discard a submission.
async function change(db, me, ctx, action, data, outputs) {
  for (let attempt = 1; ; attempt++) {
    const { store, prior } = await readWork(db, me, data, ctx.now)
    const changes = mutate(store, ctx, action, data, outputs)
    try {
      await saveCampus(db, me, changes, prior)
      return { store, changes, created:!prior }
    } catch (error) {
      if (error.status !== 409 || attempt === 4) throw error
    }
  }
}

// Edits answer with the changed record only. The client merges it.
function patch({ store, changes, created }, ctx, action) {
  const [{ id }] = changes.attempts
  const state = view(store, ctx)
  const attempts = state.attempts.filter(a => a.id === id).map(a => {
    const full = { ...a, partial:false, ...(ctx.me.role === 'student' && { events:[], totals:undefined }) }
    if (created || ['start','run','submit'].includes(action)) return full
    const { runs, events, code, comments, partial, ...rest } = full
    return { ...rest, ...(action === 'save' && { code }), ...(action === 'comment' && { comments }) }
  })
  return { patch:{ attempts, problems:action === 'start' ? state.problems : [] }, result:changes.result }
}

async function campus(req, res, action, data, env) {
  verifyCampus(env)
  check(req.headers.origin === env.LAB_ORIGIN, 'Use the university HTTPS site.', 403)
  const { db } = await connect(env)
  const sessions = db.collection('sessions')
  const users = db.collection('users')
  const name = '__Host-lab'
  const current = getToken(req, name)
  const ip = clientIp(req)
  let account = null
  async function open(user) {
    const id = token()
    await sessions.insertOne({_id:digest(id), userId:user.id, ip, seenAt:new Date(), expiresAt:new Date(Date.now()+sessionHours*3600000)})
    // No Max-Age: on a shared lab PC the sign-in ends with the browser.
    setToken(res, name, id)
    return digest(id)
  }
  if (action === 'login') {
    check(typeof data.id === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(data.id), 'Invalid ID or password.', 401)
    // Keyed by ID and address, so nobody can lock a classmate out from another PC.
    // The wider limit per ID stops guessing spread over many machines.
    const who = data.id.toUpperCase()
    const bucket = await rateLimit(db, 'login-' + digest(who + '|' + ip), 10, 300000)
    const wide = await rateLimit(db, 'login-id-' + digest(who), 100, 300000)
    account = await users.findOne({_id:data.id}) || await users.findOne({_id:who})
    try { await authenticate(account, data.password) }
    catch (error) {
      if (error.status === 401) await audit(db, who, 'login-failed', account?.id || null, ip)
      throw error
    }
    check(!account.temporaryUntil || account.temporaryUntil > new Date(), 'This temporary password has expired. Ask your faculty for a new one.', 401)
    await db.collection('limits').deleteMany({_id:{$in:[bucket, wide]}})
    const id = await open(account)
    if (current) await sessions.deleteOne({_id:digest(current)})
    // One sign-in per student: a shared password signs the other person out.
    if (account.role === 'student') await sessions.deleteMany({userId:account.id, _id:{$ne:id}})
    await users.updateOne({_id:account.id}, {$set:{lastLoginAt:new Date()}})
    await audit(db, account.id, 'login', account.id, ip)
  } else if (action === 'logout') {
    if (current) await sessions.deleteOne({_id:digest(current)})
    setToken(res, name, '', 0)
  } else if (current) {
    const now = Date.now()
    const session = await sessions.findOne({_id:digest(current), expiresAt:{$gt:new Date(now)}, seenAt:{$gt:new Date(now - idleMinutes*60000)}})
    account = session && await users.findOne({_id:session.userId, disabled:{$ne:true}})
    // Background polling alone does not keep an abandoned screen signed in.
    if (account && (action !== 'state' || data.active === true) && now - session.seenAt > 60000) {
      await sessions.updateOne({_id:session._id}, {$set:{seenAt:new Date(now)}})
    }
  }
  const me = account && publicUser(account)
  const ctx = {mode:'campus', me, now:Date.now(), examReady:examReady(req,env)}
  if (!me) {
    check(reading(action), 'Sign in to continue.', 401)
    return view(null, ctx)
  }
  throttle('all-' + me.id, 300)
  if (action === 'password') {
    await rateLimit(db, 'password-' + me.id, 10, 300000)
    await changePassword(db, account, data, ip)
    await open(me)
    return {ok:true}
  }
  if (account.mustChange) {
    check(reading(action), 'Choose your own password first.', 403)
    return {...view(null, {...ctx, me:null}), setup:{id:me.id, name:me.name}}
  }
  if (accountActions.includes(action)) {
    throttle('accounts-' + me.id, 40)
    return manageAccounts(db, me, action, data, ip)
  }
  let result
  if (['import','post','edit','withdraw','extend'].includes(action)) {
    const { store } = await readState(db, me, null, ctx.now)
    const changes = mutate(store, ctx, action, data)
    await saveCampus(db, me, changes)
    if (changes.edited) {
      const { edited, previous } = changes
      const detail = action === 'withdraw' ? (edited.withdrawn ? 'withdrawn' : 'restored') :
        action === 'extend' ? data.studentIds.join(', ') + ' · ' + (data.dueAt === null ? 'removed' : new Date(data.dueAt).toISOString()) :
        [previous, edited].map(a => [a.title, a.opensAt, a.dueAt].join(' ')).join(' → ')
      await audit(db, me.id, action, edited.id, ip, detail)
    }
    result = changes.result
  } else if (!reading(action)) {
    if (action === 'event') throttle('event-' + me.id + '-' + String(data.type).slice(0, 20), 60)
    let outputs
    if (running(action)) {
      const request = runRequest((await readWork(db, me, data, ctx.now)).store, ctx, data)
      check(!judging.has(me.id), 'Your previous run is still in progress.', 429)
      judging.add(me.id)
      try {
        await rateLimit(db, 'judge-' + me.id, 15, 60000)
        outputs = await judge(request, env)
      } finally { judging.delete(me.id) }
    }
    // Admit the request using server receipt time. A private runner queue may
    // finish after the deadline, but no subsequent request can change the code.
    const work = await change(db, me, ctx, action, data, outputs)
    return patch(work, {...ctx,now:Date.now()}, action)
  }
  const { store, counts, focus } = await readState(db, me, data.scope)
  const state = {...view(store, {...ctx,now:Date.now()}), counts, focus}
  if (me.role === 'student') state.attempts = state.attempts.map(a => ({...a, events:[], totals:undefined}))
  const etag = digest(JSON.stringify(state))
  return action === 'state' && data.etag === etag ? {unchanged:true} : {...state, etag, result}
}

async function readBody(req) {
  let body = req.body
  if (body === undefined) {
    const chunks = []
    let length = 0
    for await (const chunk of req) {
      length += chunk.length
      check(length <= 512000, 'Payload too large.', 413)
      chunks.push(chunk)
    }
    body = Buffer.concat(chunks).toString('utf8')
  }
  if (typeof body === 'string') {
    try { body = JSON.parse(body) } catch { throw new InputError('Invalid JSON.') }
  }
  check(body && typeof body === 'object' && !Array.isArray(body), 'Expected an object.')
  check(Buffer.byteLength(JSON.stringify(body)) <= 512000, 'Payload too large.', 413)
  return body
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  try {
    const mode = process.env.LAB_MODE || 'demo'
    check(mode === 'demo' || mode === 'campus', 'Invalid lab mode.', 503)
    check(req.method === 'POST', 'Use POST.', 405)
    check(req.headers['content-type']?.split(';')[0] === 'application/json', 'Use JSON.', 415)
    const action = new URL(req.url, 'http://localhost').searchParams.get('action')
    check(action && /^[a-z]{3,12}$/.test(action), 'Unknown action.')
    const payload = await readBody(req)
    const response = await (mode === 'demo' ? demo : campus)(req, res, action, payload, process.env)
    res.statusCode = 200
    res.end(JSON.stringify(response))
  } catch (error) {
    const known = error instanceof InputError
    // Name and code only: messages can contain student data.
    if (!known) console.error(new Date().toISOString(), 'API failure', error?.name, error?.code ?? '', error?.stack?.split('\n')[1]?.trim() ?? '')
    res.statusCode = known ? error.status : 503
    res.end(JSON.stringify({ error:known ? error.message : 'Lab service unavailable. Check your university server configuration.' }))
  }
}
