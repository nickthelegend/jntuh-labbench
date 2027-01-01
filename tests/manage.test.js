import test from 'node:test'
import assert from 'node:assert/strict'
import { seed } from '../server/demo.js'
import { mutate, sections, view } from '../server/domain.js'

const now = Date.parse('2026-05-10T12:00:00Z')
const at = minutes => new Date(now + minutes * 60000).toISOString()
function setup() {
  const store = seed(now)
  const ctx = (i, later = 0) => ({ me:store.users[i], mode:'campus', examReady:true, now:now + later * 60000 })
  const get = id => store.assignments.find(a => a.id === id)
  const edit = (id, change, who = ctx(1)) => { const a = get(id)
    return mutate(store, who, 'edit', { assignmentId:id, revision:a.revision || 0, title:a.title, opensAt:a.opensAt, dueAt:a.dueAt, ...change }) }
  return { store, ctx, get, edit, student:ctx(0), faculty:ctx(1), head:ctx(2), other:{ ...ctx(1), me:{ ...store.users[1], id:'f2', section:sections[2] } } }
}

test('only staff of the section can edit, withdraw or extend', () => {
  const { store, student, other, head } = setup()
  const data = { assignmentId:'lab-search', withdrawn:true, studentIds:['student'], dueAt:at(99999), revision:0, title:'x', opensAt:at(-120) }
  for (const action of ['edit', 'withdraw', 'extend']) {
    assert.throws(() => mutate(store, student, action, data), /Staff/)
    assert.throws(() => mutate(store, other, action, data), /Unknown/)
  }
  mutate(store, head, 'withdraw', data)
  for (const assignmentId of [undefined, { $ne:1 }, 'none']) assert.throws(() => mutate(store, head, 'withdraw', { ...data, assignmentId }), /Unknown/)
})

test('edits change the deadline for students and protect started work', () => {
  const { store, ctx, edit, student } = setup()
  edit('lab-search', { title:'Renamed', opensAt:at(-60), dueAt:at(30) })
  assert.equal(view(store, student).assignments.find(a => a.id === 'lab-search').title, 'Renamed')
  const work = { assignmentId:'lab-search', code:'x' }
  assert.throws(() => mutate(store, ctx(0, 31), 'save', work), /deadline/)
  edit('lab-search', { dueAt:at(60) }, ctx(1, 31))
  mutate(store, ctx(0, 31), 'save', work)
  assert.throws(() => edit('lab-search', { opensAt:at(40) }), /opening time/)
  assert.throws(() => edit('lab-search', { revision:0 }), /Someone else/)
  assert.throws(() => edit('lab-search', { dueAt:at(-1) }), /future/)
  assert.throws(() => edit('lab-search', { dueAt:'never' }), /future/)
  assert.throws(() => edit('lab-search', { title:'' }), /title/)
  edit('lab-search', { title:'Fixed typo' }, ctx(1, 500))
  assert.throws(() => edit('practice-reverse', { opensAt:at(-9999) }), /opening time/)
  edit('practice-reverse', { dueAt:at(1440 * 3) })
})

test('a withdrawn assignment disappears for students, keeps work and can be restored', () => {
  const { store, student, faculty } = setup()
  const work = { assignmentId:'lab-search', code:'kept' }
  mutate(store, student, 'save', work)
  mutate(store, faculty, 'withdraw', { ...work, withdrawn:true })
  const hidden = view(store, student)
  assert.ok(!JSON.stringify(hidden).includes('lab-search') && !hidden.problems.some(p => p.id === 'search'))
  for (const action of ['save', 'start', 'event', 'submit']) assert.throws(() => mutate(store, student, action, work), /assigned/)
  assert.ok(view(store, faculty).attempts.some(a => a.code === 'kept'))
  assert.throws(() => mutate(store, faculty, 'extend', { ...work, studentIds:['student'], dueAt:at(99999) }), /Restore/)
  mutate(store, faculty, 'withdraw', { ...work, withdrawn:false })
  mutate(store, student, 'save', work)
  const daily = view(store, faculty).assignments.find(a => a.kind === 'practice')
  mutate(store, faculty, 'withdraw', { assignmentId:daily.id, withdrawn:true })
  assert.ok(!view(store, student).assignments.some(a => a.kind === 'practice'))
})

test('extra time applies to the chosen student only, including in exams', () => {
  const { store, ctx, get, edit, student, faculty } = setup()
  const id = 'exam-leader', due = 1440, work = { assignmentId:id, code:'x' }
  const classmate = later => ({ ...ctx(3, later) })
  for (const who of [student, classmate(0)]) mutate(store, who, 'start', work)
  const give = (studentIds, dueAt) => mutate(store, faculty, 'extend', { assignmentId:id, studentIds, dueAt })
  give(['student'], at(due + 30))
  const mine = view(store, ctx(0, due + 10))
  const item = mine.assignments.find(a => a.id === id)
  assert.equal(item.dueAt, at(due + 30))
  assert.equal(item.extended, true)
  assert.ok(mine.problems.find(p => p.id === 'leader').description)
  mutate(store, ctx(0, due + 10), 'save', work)
  assert.throws(() => mutate(store, ctx(0, due + 30), 'save', work), /deadline/)
  // The classmate is closed out and cannot tell that anyone has more time.
  assert.throws(() => mutate(store, classmate(due + 10), 'save', work), /deadline/)
  const theirs = JSON.stringify(view(store, classmate(due + 10)))
  assert.ok(!/extensions|extended|lastDueAt|revision/.test(theirs) && !theirs.includes(at(due + 30)))
  // Staff feedback waits for the last person.
  const note = { attemptId:id + ':' + store.users[3].id, text:'Hint' }
  assert.throws(() => mutate(store, ctx(1, due + 10), 'comment', note), /after the deadline/)
  mutate(store, ctx(1, due + 30), 'comment', note)
  assert.throws(() => give(['faculty'], at(due + 30)), /students/)
  assert.throws(() => give(['nobody'], at(due + 30)), /students/)
  assert.throws(() => give('student', at(due + 30)), /students/)
  assert.throws(() => give(['student'], at(due - 30)), /later/)
  assert.throws(() => mutate(store, faculty, 'extend', { assignmentId:'practice-reverse', studentIds:['student'], dueAt:at(99999) }), /practice/)
  edit(id, { dueAt:at(due + 60) })
  assert.deepEqual(get(id).extensions, [])
  give(['student'], at(due + 90))
  give(['student'], null)
  assert.equal(view(store, student).assignments.find(a => a.id === id).dueAt, at(due + 60))
})
