// Campus account management. Faculty manage students in their own section.
// Coordinators manage students and faculty in every section. Coordinators
// themselves are created and reset only from the server console (enroll.js),
// so no web account can create or take over an equal or higher one.
import { check, sections } from './domain.js'
import { authenticate, credentials, provision, temporaryPassword } from './security.js'

export const accountActions = ['roster', 'enroll', 'reset', 'access']
const temporaryDays = 7
export const temporary = () => ({ mustChange:true, temporaryUntil:new Date(Date.now() + temporaryDays * 86400000) })

export async function audit(db, actor, action, target, ip, detail) {
  await db.collection('audit').insertOne({ at:new Date(), actor, action, target, ip, ...(detail && { detail }) })
}

export function accountScope(me) {
  check(me?.role === 'faculty' || me?.role === 'coordinator', 'Staff only.', 403)
  return me.role === 'coordinator' ? { role:{ $in:['student', 'faculty'] } } : { role:'student', section:me.section }
}

const fields = { _id:0, id:1, name:1, role:1, section:1, disabled:1, mustChange:1, lastLoginAt:1 }
const roster = (db, me) => db.collection('users').find(accountScope(me), { projection:fields }).sort({ section:1, role:1, id:1 }).toArray()

export async function manageAccounts(db, me, action, data, ip) {
  const scope = accountScope(me)
  const users = db.collection('users')
  if (action === 'roster') return { roster:await roster(db, me) }
  let issued
  if (action === 'enroll') {
    const role = data.role ?? 'student'
    check(role === 'student' || (role === 'faculty' && me.role === 'coordinator'), 'You cannot create this type of account.', 403)
    check(sections.includes(data.section) && (me.role === 'coordinator' || data.section === me.section), 'Choose your assigned section.', 403)
    check(Array.isArray(data.users) && data.users.length > 0 && data.users.length <= 80, 'Add 1 to 80 accounts at a time.')
    const people = data.users.map((u, i) => {
      check(typeof u?.id === 'string' && /^[a-zA-Z0-9_-]{3,60}$/.test(u.id), 'Line ' + (i + 1) + ': check the ID.')
      check(typeof u.name === 'string' && u.name.trim() && u.name.length <= 80, 'Line ' + (i + 1) + ': check the name.')
      return { id:u.id.toUpperCase(), name:u.name.trim(), role, section:data.section, password:temporaryPassword() }
    })
    check(new Set(people.map(p => p.id)).size === people.length, 'An ID appears twice in the list.')
    const taken = await users.find({ _id:{ $in:people.map(p => p.id) } }, { projection:{ _id:1 } }).toArray()
    check(!taken.length, 'Already enrolled: ' + taken.slice(0, 5).map(u => u._id).join(', ') + '. Nobody was added.', 409)
    const records = []
    // One at a time, so a large import never starves students signing in.
    for (const p of people) records.push({ ...await provision(p), ...temporary(), createdBy:me.id })
    await users.insertMany(records)
    for (const p of people) await audit(db, me.id, 'enroll', p.id, ip, role + ' · ' + data.section)
    issued = people.map(({ id, name, password }) => ({ id, name, password }))
  } else {
    check(typeof data.id === 'string' && data.id !== me.id, 'Choose an account.')
    // The scope is part of the update itself. An out-of-scope ID looks like a missing one.
    const filter = { $and:[{ _id:data.id }, scope] }
    let change
    if (action === 'reset') {
      check(await users.findOne(filter, { projection:{ _id:1 } }), 'Unknown account.', 404)
      const password = temporaryPassword()
      change = { ...await credentials(password), ...temporary() }
      issued = [{ id:data.id, password }]
    } else {
      check(typeof data.disabled === 'boolean', 'Choose enable or disable.')
      change = { disabled:data.disabled }
    }
    const account = await users.findOneAndUpdate(filter, { $set:change }, { projection:{ name:1 }, returnDocument:'after' })
    check(account, 'Unknown account.', 404)
    if (issued) issued[0].name = account.name
    await db.collection('sessions').deleteMany({ userId:data.id })
    await audit(db, me.id, action === 'reset' ? 'reset' : data.disabled ? 'disable' : 'enable', data.id, ip)
  }
  return { roster:await roster(db, me), ...(issued && { issued }) }
}

export async function changePassword(db, account, data, ip) {
  await authenticate(account, data.current)
  const next = data.password
  check(typeof next === 'string' && next.length >= 14 && next.length <= 256, 'Use 14 to 256 characters. Three or four random words work well.')
  const plain = next.toLowerCase()
  check(next !== data.current, 'Choose a password you have not just used.')
  check(!plain.includes(account.id.toLowerCase()) && new Set(plain).size >= 6, 'Choose a password without your ID or repeated characters.')
  // Matching the old hash stops a reset and a change from overwriting each other.
  const saved = await db.collection('users').updateOne({ _id:account.id, credential:account.credential },
    { $set:await credentials(next), $unset:{ mustChange:'', temporaryUntil:'' } })
  check(saved.matchedCount, 'This account changed. Sign in again.', 409)
  await db.collection('sessions').deleteMany({ userId:account.id })
  await audit(db, account.id, 'password', account.id, ip)
}
