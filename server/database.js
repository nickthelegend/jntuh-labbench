import { MongoClient } from 'mongodb'
import { check, dailyAssignments, InputError, summarize } from './domain.js'
import { publicUser } from './security.js'

const conflict = () => new InputError('The record changed in another session. Refresh and retry.', 409)
let setup
export async function connect(env) {
  if (!setup) setup = initialise(env).catch(error => { setup = null; throw error })
  return setup
}
async function initialise(env) {
  const client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 12 })
  try {
    await client.connect()
    const db = client.db(env.LAB_DB || (env.LAB_MODE === 'campus' ? 'jntuh_lab' : 'jntuh_lab_demo'))
    const ttl = env.LAB_MODE === 'campus' ? ['sessions','limits'] : ['demo']
    for (const name of ttl) await db.collection(name).createIndex({expiresAt:1}, {expireAfterSeconds:0})
    if (env.LAB_MODE === 'campus') {
      await db.collection('sessions').createIndex({userId:1})
      await db.collection('users').createIndex({section:1, role:1})
      await db.collection('attempts').createIndex({'value.studentId':1})
      // Covers the per-assignment totals, so they never read submitted code.
      await db.collection('attempts').createIndex({section:1, 'value.assignmentId':1, 'value.status':1})
      await db.collection('assignments').createIndex({'value.section':1})
      await db.collection('problems').createIndex({ownerId:1})
      await db.collection('audit').createIndex({at:1}, {expireAfterSeconds:400 * 86400})
    }
    return { db, client }
  } catch (error) { await client.close(); throw error }
}

// Counts attempts before checking them, so parallel guesses cannot slip past.
export async function rateLimit(db, bucket, max, window) {
  const n = Math.floor(Date.now() / window)
  const record = await db.collection('limits').findOneAndUpdate({ _id: bucket + ':' + n },
    { $inc:{ count:1 }, $setOnInsert:{ expiresAt:new Date((n + 1) * window) } },
    { upsert:true, returnDocument:'after' })
  check(record.count <= max, 'Too many requests. Please wait and retry.', 429)
  return record._id
}

const values = rows => rows.map(row => row.value)
const brief = { version:1, 'value.id':1, 'value.assignmentId':1, 'value.studentId':1, 'value.status':1,
  'value.updatedAt':1, 'value.submittedAt':1, 'value.changedSinceRun':1, summary:1 }
const listed = ({ value, summary }) => ({ ...value, summary, partial:true, code:'', runs:[], events:[], comments:[] })
const outline = { 'value.id':1, 'value.title':1, 'value.course':1, 'value.difficulty':1, 'value.language':1, testCount:{$size:'$value.tests'} }
const outlined = ({ value, testCount }) => ({ ...value, testCount, partial:true, description:'', starterCode:'', tests:[] })
const key = value => typeof value === 'string' && value.length <= 200 ? value : null

// What one screen needs: lists are summaries, and only the open task, attempt
// or problem is loaded in full. `scope` is a hint. Access is decided here and in view().
export async function readState(db, me, scope, now = Date.now()) {
  const section = me.role === 'coordinator' ? null : me.section
  const student = me.role === 'student'
  const focus = key(scope?.focus), detail = key(scope?.detail)
  const attempts = db.collection('attempts')
  const mine = { ...(section && {section}), ...(student && {'value.studentId':me.id}) }
  const [users, assignmentRows, rows, full, groups] = await Promise.all([
    db.collection('users').find({ ...(section && {section}), disabled:{$ne:true},
      ...(student && {$or:[{id:me.id},{role:{$ne:'student'}}]}) },
      {projection:{id:1,role:1,section:1,name:1}}).toArray(),
    db.collection('assignments').find(section ? {'value.section':section} : {}).sort({createdAt:-1}).toArray(),
    student || focus ? attempts.find(student ? mine : { ...mine, 'value.assignmentId':focus }, {projection:brief}).toArray() : [],
    student ? focus && attempts.findOne({ ...mine, _id:focus + ':' + me.id }) : detail && attempts.findOne({ ...mine, _id:detail }),
    student ? [] : attempts.aggregate([
      { $match:section ? {section} : {section:{$gt:''}} },
      { $group:{ _id:'$value.assignmentId', total:{$sum:1}, submitted:{$sum:{$cond:[{$eq:['$value.status','submitted']},1,0]}} } }
    ]).toArray()
  ])
  const assignments = values(assignmentRows)
  const list = rows.filter(r => r._id !== full?._id).map(listed)
  if (full) list.push({ ...full.value, summary:full.summary || summarize(full.value) })
  const history = student ? list.map(a => a.assignmentId) : groups.map(g => g._id)
  const open = student && focus && dailyAssignments({ assignments, attempts:[], problems:[], history }, now).find(a => a.id === focus)
  const wanted = student ? open?.problemId : key(scope?.problem)
  // Lecturers see their bank and the questions posted to their section.
  // Coordinators have department-wide review access.
  const assigned = {_id:{$in:assignments.flatMap(a => a.problemIds || [a.problemId])}}
  const access = student ? assigned : section ? {$or:[assigned,{ownerId:me.id}]} : {}
  const [outlines, problem] = await Promise.all([
    db.collection('problems').find(access, {projection:outline}).toArray(),
    wanted && db.collection('problems').findOne({ $and:[{_id:wanted}, access] })
  ])
  const problems = outlines.map(p => p._id === problem?._id ? problem.value : outlined(p))
  const counts = student ? undefined : Object.fromEntries(groups.map(({ _id, total, submitted }) => [_id, { total, submitted }]))
  return { store:{ users:users.map(publicUser), assignments, attempts:list, problems, history }, counts, focus }
}

// The single assignment, attempt and problem that a student edit or a comment touches.
export async function readWork(db, me, data, now = Date.now()) {
  const section = me.role === 'coordinator' ? null : me.section
  const byAttempt = data.attemptId !== undefined
  const id = key(byAttempt ? data.attemptId : data.assignmentId)
  const empty = { store:{ users:[], assignments:[], attempts:[], problems:[] }, prior:null }
  if (!id) return empty
  const prior = await db.collection('attempts').findOne({ _id:byAttempt ? id : id + ':' + me.id,
    ...(section && {section}), ...(me.role === 'student' && {'value.studentId':me.id}) })
  const assignmentId = byAttempt ? prior?.value.assignmentId : id
  if (!assignmentId) return empty
  const row = await db.collection('assignments').findOne({ _id:assignmentId.split('@')[0], ...(section && {'value.section':section}) })
  if (!row) return empty
  const attempts = prior ? [prior.value] : []
  const item = dailyAssignments({ assignments:[row.value], attempts, problems:[] }, now).find(a => a.id === assignmentId)
  const problem = item && await db.collection('problems').findOne({_id:item.problemId})
  return { store:{ users:[], assignments:[row.value], attempts, problems:problem ? [problem.value] : [] }, prior }
}

export async function saveCampus(db, me, changes, prior) {
  if (changes.problems) {
    await db.collection('problems').insertMany(changes.problems.map(value =>
      ({ _id:value.id, ownerId:me.id, value })))
  }
  if (changes.assignments) {
    const [value] = changes.assignments
    const ids = [...new Set(value.problemIds || [value.problemId])]
    // Reserve each question before publication, so two concurrent faculty
    // posts cannot publish an exam question as a practice problem.
    const exam = value.kind === 'exam'
    const claim = await db.collection('problems').updateMany(
      { _id:{$in:ids}, usage: exam ? {$exists:false} : {$ne:'exam'} },
      { $set: {usage:exam ? 'exam' : 'teaching'} })
    check(claim.matchedCount === ids.length, 'Import a separate question for the exam.', 409)
    await db.collection('assignments').insertOne({ _id:value.id, ownerId:me.id, createdAt:new Date(), value })
  }
  if (changes.edited) {
    const { edited:value, previous } = changes
    // null also matches postings that have never been edited.
    const write = await db.collection('assignments').updateOne({ _id:value.id, 'value.revision':previous.revision ?? null }, { $set:{value} })
    if (!write.matchedCount) throw conflict()
  }
  if (changes.attempts) {
    const [value] = changes.attempts
    const summary = summarize(value)
    if (!prior) {
      try { await db.collection('attempts').insertOne({_id:value.id, version:1, section:me.section, summary, value}) }
      catch (e) { if (e.code === 11000) throw conflict(); throw e }
    } else {
      // Write only what changed. An autosave should not rewrite every stored run.
      const set = { summary }
      for (const name of Object.keys(value)) if (value[name] !== prior.value[name]) set['value.' + name] = value[name]
      const write = await db.collection('attempts').updateOne({ _id:value.id, version:prior.version }, { $set:set, $inc:{version:1} })
      if (!write.matchedCount) throw conflict()
    }
  }
}
