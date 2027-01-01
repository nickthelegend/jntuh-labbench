import { audit, temporary } from './accounts.js'
import { connect } from './database.js'
import { check } from './domain.js'
import { credentials, provision, temporaryPassword, verifyDeployment } from './security.js'

// Server console only. Creates the first coordinator, or any roster, from JSON on stdin.
//   node server/enroll.js < roster.json     insert-only, never changes existing accounts
//   node server/enroll.js --reset ID        new temporary password, e.g. a locked-out coordinator
// Leave "password" out of the JSON to have one generated and printed once.
async function main() {
  check(process.env.LAB_MODE === 'campus', 'Set LAB_MODE=campus.')
  verifyDeployment(process.env)
  const [flag, id] = process.argv.slice(2)
  check(!flag || (flag === '--reset' && id), 'Usage: enroll.js < roster.json, or enroll.js --reset ID')
  const { db, client } = await connect(process.env)
  const users = db.collection('users')
  try {
    if (flag) {
      const password = temporaryPassword()
      const { matchedCount } = await users.updateOne({_id:id}, {$set:{...await credentials(password), ...temporary()}})
      check(matchedCount, 'Unknown ID.')
      await db.collection('sessions').deleteMany({userId:id})
      await audit(db, 'console', 'reset', id, 'console')
      console.log('Temporary password for', id + ':', password)
      return
    }
    let raw = ''
    for await (const chunk of process.stdin) raw += chunk
    const list = JSON.parse(raw)
    check(Array.isArray(list) && list.length && list.every(u => typeof u?.id === 'string'), 'Expected a list of accounts.')
    const people = list.map(u => ({...u, id:u.id.toUpperCase(), password:u.password ?? temporaryPassword()}))
    check(new Set(people.map(u => u.id)).size === people.length, 'Expected unique IDs.')
    const records = []
    for (const user of people) records.push({...await provision(user), ...temporary(), createdBy:'console'})
    const exists = await users.findOne({_id:{$in:records.map(u => u.id)}})
    check(!exists, 'One or more IDs already exist.')
    const {insertedCount} = await users.insertMany(records)
    for (const user of records) await audit(db, 'console', 'enroll', user.id, 'console', user.role + ' · ' + user.section)
    people.forEach((user, i) => { if (list[i].password === undefined) console.log(user.id + ',' + user.password) })
    console.error('Enrolled', insertedCount, 'lab users. Each must choose a new password at first sign-in, within 7 days.')
  } finally { await client.close() }
}
main().catch(error => {
  console.error(error.status ? error.message : 'Enrollment failed. Check JSON and database connectivity.')
  process.exitCode = 1
})
