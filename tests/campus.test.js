import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import handler from '../api/index.js'
import { connect } from '../server/database.js'
import { provision, verifyDeployment } from '../server/security.js'
import { seed } from '../server/demo.js'
import { sections } from '../server/domain.js'

const origin = 'https://lab.internal'
async function call(action, data={}, who={}) {
  const out = {}
  await handler({method:'POST',url:'/api?action='+action,body:data,
    headers:{origin,cookie:who.cookie||'','content-type':'application/json','x-real-ip':who.ip||'10.0.0.1'}},{
    setHeader(k,v) { if (k === 'Set-Cookie') { out.raw = v; out.cookie = v.split(';')[0] } },
    end(raw) { out.status = this.statusCode; out.raw_body = raw; out.state = JSON.parse(raw) }
  })
  return out
}
const password = 'quiet river paints stone'

test('a deployment needs database credentials and a runner token', () => {
  const env = {LAB_ORIGIN:origin, MONGODB_URI:'mongodb://app:longsecret@127.0.0.1/x', LAB_DB:'jntuh_lab'}
  assert.equal(verifyDeployment(env).length, 2)
  assert.throws(()=>verifyDeployment({...env,MONGODB_URI:'mongodb://127.0.0.1/x'}), /username/)
  assert.throws(()=>verifyDeployment({...env,MONGODB_URI:'mongodb://app:REPLACE@127.0.0.1/x'}), /username/)
  assert.throws(()=>verifyDeployment({...env,JUDGE0_URL:'http://10.0.0.2:2358'}), /JUDGE0_TOKEN/)
  assert.throws(()=>verifyDeployment({...env,LAB_DB:'jntuh_lab_demo'}), /demo/)
})

test('campus accounts, sessions, evidence and scoped data', {skip:!process.env.LAB_TEST_MONGO}, async t => {
  let during
  const fake = createServer(async (req,res) => {
    if (req.method === 'POST') { for await (const _ of req); return res.end('{"token":"x"}') }
    if (during) { const run = during; during = null; await run() }
    res.end(JSON.stringify({status:{id:3},stdout:Buffer.from('NO').toString('base64')}))
  })
  fake.listen(0,'127.0.0.1')
  await once(fake,'listening')
  t.after(()=>fake.close())
  Object.assign(process.env,{LAB_MODE:'campus',MONGODB_URI:process.env.LAB_TEST_MONGO,LAB_ORIGIN:origin,
    LAB_DB:'labtest_'+crypto.randomUUID().replaceAll('-',''),JUDGE0_URL:'http://127.0.0.1:'+fake.address().port})
  const {db,client} = await connect(process.env)
  t.after(async()=>{ await db.dropDatabase(); await client.close() })
  const [section, other] = sections
  const add = async (id,role,section) => db.collection('users').insertOne(await provision({id,name:id+' name',role,section,password}))
  await Promise.all([add('FAC1','faculty',section), add('FAC2','faculty',other), add('HEAD','coordinator',section), add('HEAD2','coordinator',section), add('STU9','student',other)])
  const login = async (id,pw=password,ip) => call('login',{id,password:pw},{ip})
  const [fac1,fac2,head] = [await login('FAC1'),await login('FAC2'),await login('HEAD')]
  let s1, s2, temp

  await t.test('faculty enrol only students in their own section', async () => {
    const users = [{id:'stu1',name:'One'},{id:'STU2',name:'Two'}]
    const made = await call('enroll',{section,users},fac1)
    assert.equal(made.status,200)
    temp = Object.fromEntries(made.state.issued.map(u=>[u.id,u.password]))
    assert.deepEqual(Object.keys(temp),['STU1','STU2'])
    assert.ok(!/credential|salt/.test(made.raw_body))
    assert.equal((await call('enroll',{section:other,users:[{id:'X11',name:'x'}]},fac1)).status,403)
    assert.equal((await call('enroll',{section,role:'faculty',users:[{id:'X11',name:'x'}]},fac1)).status,403)
    for (const who of [fac1,head]) assert.equal((await call('enroll',{section,role:'coordinator',users:[{id:'X11',name:'x'}]},who)).status,403)
    assert.equal((await call('enroll',{section,users},fac1)).status,409)
    assert.equal(await db.collection('users').countDocuments({_id:'X11'}),0)
  })
  await t.test('a temporary password opens nothing until it is replaced', async () => {
    const first = await login('stu1',temp.STU1)
    assert.equal(first.state.me,null)
    assert.equal(first.state.setup.id,'STU1')
    assert.equal((await call('roster',{},first)).status,403)
    assert.equal((await call('save',{assignmentId:'x',code:'x'},first)).status,403)
    assert.equal((await call('password',{current:'wrong',password},first)).status,401)
    assert.equal((await call('password',{current:temp.STU1,password:'short'},first)).status,400)
    const changed = await call('password',{current:temp.STU1,password},first)
    assert.equal(changed.status,200)
    assert.equal((await call('state',{},first)).state.me,null)
    assert.equal((await call('state',{},changed)).state.me.id,'STU1')
    assert.equal((await login('STU1',temp.STU1)).status,401)
    await db.collection('users').updateOne({_id:'STU2'},{$set:{temporaryUntil:new Date(0)}})
    assert.match((await login('STU2',temp.STU2)).state.error,/expired/)
  })
  await t.test('students reach no staff action', async () => {
    s1 = await login('STU1')
    for (const action of ['roster','enroll','reset','access']) assert.equal((await call(action,{id:'STU2',disabled:true,section,users:[{id:'X12',name:'x'}]},s1)).status,403)
    for (const action of ['import','post']) assert.equal((await call(action,{problems:seed().problems},s1)).status,403)
  })
  await t.test('resets and disables stay in scope and end sessions', async () => {
    for (const id of ['STU9','FAC2','HEAD','nobody']) {
      assert.equal((await call('reset',{id},fac1)).status,404)
      assert.equal((await call('access',{id,disabled:true},fac1)).status,404)
    }
    assert.equal((await call('reset',{id:{$ne:null}},fac1)).status,400)
    assert.equal((await call('reset',{id:'HEAD2'},head)).status,404)
    assert.equal((await call('reset',{id:'HEAD'},head)).status,400)
    assert.equal((await call('roster',{},fac1)).state.roster.length,2)
    const again = await call('reset',{id:'STU2'},fac1)
    const two = await login('STU2',again.state.issued[0].password)
    s2 = await call('password',{current:again.state.issued[0].password,password},two)
    await call('access',{id:'STU2',disabled:true},fac1)
    assert.equal((await call('state',{},s2)).state.me,null)
    assert.equal((await login('STU2')).status,401)
    await call('access',{id:'STU2',disabled:false},fac1)
    s2 = await login('STU2')
    assert.equal(s2.status,200)
    assert.ok(await db.collection('audit').countDocuments({actor:'FAC1',action:'reset',target:'STU2'}))
  })
  await t.test('nobody can lock a classmate out from another computer', async () => {
    let last
    for (let i=0;i<12;i++) last = await login(i%2?'stu2':'STU2','wrong','10.0.0.66')
    assert.equal(last.status,429)
    s2 = await login('STU2',password,'10.0.0.7')
    assert.equal(s2.status,200)
  })
  await t.test('sessions end with the browser, when idle, and on a second student sign-in', async () => {
    assert.ok(!/Max-Age/.test(s2.raw) && /HttpOnly; SameSite=Strict; Secure/.test(s2.raw))
    const newer = await login('STU2',password,'10.0.0.7')
    assert.equal((await call('state',{},s2)).state.me,null)
    s2 = newer
    const old = new Date(Date.now()-10*60000)
    await db.collection('sessions').updateMany({userId:'STU2'},{$set:{seenAt:old}})
    await call('state',{active:false},s2)
    assert.equal(+(await db.collection('sessions').findOne({userId:'STU2'})).seenAt,+old)
    await call('state',{active:true},s2)
    assert.ok((await db.collection('sessions').findOne({userId:'STU2'})).seenAt > old)
    await db.collection('sessions').updateMany({userId:'STU2'},{$set:{seenAt:new Date(Date.now()-46*60000)}})
    assert.equal((await call('state',{active:true},s2)).state.me,null)
    s2 = await login('STU2',password,'10.0.0.7')
  })

  const iso = n => new Date(Date.now()+n).toISOString()
  const problem = {...seed().problems[0],title:'Secret exam topic',tests:[{input:'a',expected:'NO'},{input:'hidden-in',expected:'hidden-out',hidden:true}]}
  const bank = (await call('import',{problems:[problem,{...problem,title:'Lab'}]},fac1)).state.problems
  const post = async (title,kind,who=fac1) => (await call('post',{problemId:bank.find(p=>p.title===title).id,kind,section,opensAt:iso(-5000),dueAt:iso(36e5)},who))
  const lab = (await post('Lab','lab')).state.result.postedId
  const exam = (await post('Secret exam topic','exam')).state.result.postedId
  const work = {assignmentId:lab,code:'function solve(){return "NO"}'}

  await t.test('lists are summaries. Full records need the right scope', async () => {
    await call('start',work,s1)
    const save = await call('save',work,s1)
    assert.equal(save.state.patch.attempts.length,1)
    assert.ok(save.raw_body.length < 1000)
    const id = lab+':STU1'
    const list = (await call('state',{scope:{focus:lab}},fac1)).state
    assert.equal(list.attempts[0].code,'')
    assert.equal(list.counts[lab].total,1)
    assert.equal((await call('state',{scope:{focus:lab,detail:id}},fac1)).state.attempts[0].code,work.code)
    for (const who of [fac2,s2]) {
      const probe = await call('state',{scope:{focus:lab,detail:id,problem:bank[0].id}},who)
      assert.ok(!probe.raw_body.includes('return \\"NO\\"') && !probe.raw_body.includes('hidden-out'))
      assert.equal((await call('comment',{attemptId:id,text:'x'},who)).status,403)
    }
    assert.equal((await call('state',{scope:{focus:{$ne:1},detail:{$gt:''},problem:{$gt:''}}},fac1)).status,200)
    assert.equal((await call('save',{assignmentId:{$gt:''},code:'x'},s1)).status,403)
  })
  await t.test('unchanged polls are tiny', async () => {
    const scope = {focus:lab}
    const {state:{etag}} = await call('state',{scope},fac1)
    assert.deepEqual((await call('state',{scope,etag},fac1)).state,{unchanged:true})
  })
  await t.test('exam title, statement and hidden cases stay private outside the exam browser', async () => {
    const seen = await call('state',{scope:{focus:exam,problem:bank[0].id}},s1)
    for (const secret of ['Secret exam topic','hidden-in','hidden-out']) assert.ok(!seen.raw_body.includes(secret), secret)
    assert.equal(seen.state.problems.find(p=>p.locked).title,'Exam question')
    assert.equal((await call('start',{assignmentId:exam},s1)).status,403)
    const open = await call('state',{scope:{focus:lab}},s1)
    assert.ok(open.raw_body.includes('Hidden case') && !open.raw_body.includes('hidden-in'))
  })
  await t.test('a paste stays on record through an event flood', async () => {
    await call('event',{...work,type:'paste'},s1)
    const {throttled} = await Array.from({length:70}).reduce(async (p) => {
      const sum = await p
      const r = await call('event',{...work,type:'focus'},s1)
      return {throttled:sum.throttled + (r.status === 429)}
    }, Promise.resolve({throttled:0}))
    assert.ok(throttled >= 10)
    assert.equal((await call('event',{...work,type:'paste'},s1)).status,200)
    // Simulate a log already rolled past the paste.
    await db.collection('attempts').updateOne({_id:lab+':STU1'},{$set:{'value.events':[]}})
    await call('save',{...work,code:work.code+' '},s1)
    const row = (await call('state',{scope:{focus:lab}},fac1)).state.attempts.find(a=>a.studentId==='STU1')
    assert.equal(row.summary.signals,2)
  })
  await t.test('feedback arriving during judging does not lose the submission', async () => {
    during = () => call('comment',{attemptId:lab+':STU1',text:'Nice.'},fac1)
    const done = await call('submit',work,s1)
    assert.equal(done.status,200)
    assert.equal(done.state.patch.attempts[0].status,'submitted')
    assert.equal(done.state.patch.attempts[0].comments.length,1)
    assert.ok(!done.raw_body.includes('hidden-out'))
    assert.equal((await call('save',work,s1)).status,409)
  })
  await t.test('edit, extra time and withdrawal reach the right people through the API', async () => {
    const mine = async who => (await call('state',{scope:{focus:lab}},who)).state.assignments.find(a=>a.id===lab)
    for (const action of ['edit','withdraw','extend']) {
      const data = {assignmentId:lab,withdrawn:true,studentIds:['STU2'],dueAt:iso(72e5)}
      assert.equal((await call(action,data,s2)).status,403)
      assert.equal((await call(action,data,fac2)).status,404)
    }
    assert.equal((await call('extend',{assignmentId:lab,studentIds:['STU9'],dueAt:iso(72e5)},head)).status,400)
    const late = iso(72e5)
    assert.equal((await call('extend',{assignmentId:lab,studentIds:['STU2'],dueAt:late},fac1)).status,200)
    assert.equal((await mine(s2)).dueAt,late)
    const other = await call('state',{scope:{focus:lab}},s1)
    assert.ok(!other.raw_body.includes(late) && !other.raw_body.includes('extensions'))
    // The class deadline passes. Only the student with extra time can still work.
    await db.collection('assignments').updateOne({_id:lab},{$set:{'value.dueAt':iso(-1000)}})
    assert.equal((await call('save',work,s2)).status,200)
    const {opensAt,revision} = await mine(fac1)
    const edit = {assignmentId:lab,title:'Lab two',opensAt,dueAt:iso(36e5),revision}
    const both = await Promise.all([call('edit',edit,fac1),call('edit',{...edit,title:'Other'},head)])
    assert.deepEqual(both.map(r=>r.status).sort(),[200,409])
    during = () => call('withdraw',{assignmentId:lab,withdrawn:true},fac1)
    assert.equal((await call('submit',work,s2)).status,403)
    assert.equal(await mine(s2),undefined)
    assert.equal((await call('withdraw',{assignmentId:lab,withdrawn:false},fac1)).status,200)
    assert.equal((await call('save',work,s2)).status,200)
    assert.equal(await db.collection('audit').countDocuments({target:lab}),4)
  })
  await t.test('only one run at a time per student', async () => {
    let inner
    during = async () => { inner = await call('run',work,s2) }
    assert.equal((await call('run',work,s2)).status,200)
    assert.equal(inner.status,429)
  })
})
