import { useEffect, useState } from 'react'
import { ArrowRight, Download, KeyRound, UserCheck, UserPlus, UserX } from 'lucide-react'
import { account, sections } from '../server/client'
import { Dialog, IconButton, format } from './components'
import { SearchBox } from './Course'

const message = error => error instanceof TypeError ? 'Connection lost. Please retry.' : error.message

export function ChangePassword({ required = false, name, done, cancel }) {
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  async function save(e) {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    if (data.password !== data.repeat) return setError('The new passwords do not match.')
    setPending(true)
    try {
      await account('password', { current:data.current, password:data.password })
      done()
    } catch (e) { setError(message(e)) }
    setPending(false)
  }
  const form = <form onSubmit={save}>
    {required && <><h1>Choose your password</h1><p>Welcome, {name}. Replace the temporary password so that only you know it.</p></>}
    <label>{required ? 'Temporary password' : 'Current password'}<input name="current" type="password" required autoComplete="current-password"/></label>
    <label>New password (14 or more characters)<input name="password" type="password" required minLength={14} maxLength={256} autoComplete="new-password"/></label>
    <label>Repeat new password<input name="repeat" type="password" required autoComplete="new-password"/></label>
    <small>Three or four unrelated words are easy to remember and hard to guess.</small>
    {error && <div role="alert" className="danger">{error}</div>}
    <button className="primary" disabled={pending}>{pending ? 'Saving…' : 'Save password'} <ArrowRight/></button>
    {required && <button type="button" onClick={cancel}>Sign out</button>}
  </form>
  return required ? <main className="center sign-in">{form}</main> : <Dialog title="Change password" close={cancel}>{form}</Dialog>
}

// Names are free text. A leading apostrophe stops spreadsheets running them as formulas.
const cell = value => '"' + (/^[=+\-@\t\r]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"'
function download(issued) {
  const text = ['ID,Name,Temporary password', ...issued.map(u => [u.id, u.name, u.password].map(cell).join(','))].join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type:'text/csv' }))
  link.download = 'labbench-passwords.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function Issued({ issued, close }) {
  return <Dialog title="Temporary passwords" close={close} wide>
    <p className="warn">Shown once. Give each person only their own. They expire in 7 days and must be replaced at first sign-in.</p>
    <div className="issued">{issued.map(u => <div key={u.id} className="run-log"><b>{u.id}</b><span>{u.name}</span><code>{u.password}</code></div>)}</div>
    <div className="end"><button className="secondary" onClick={() => download(issued)}><Download/>Download CSV</button>
      <button className="primary" onClick={close}>Done</button></div>
  </Dialog>
}

function Enroll({ me, close, run }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  async function save(e) {
    e.preventDefault()
    const { section, role } = Object.fromEntries(new FormData(e.currentTarget))
    const users = text.split(/\r?\n/).filter(line => line.trim()).map(line => {
      const [id, ...name] = line.split(/[,\t]/)
      return { id:id.trim(), name:name.join(' ').replace(/\s+/g, ' ').trim() }
    })
    setPending(true)
    const failed = await run('enroll', { users, section, role })
    setPending(false)
    if (failed) setError(failed)
    else close()
  }
  const coordinator = me.role === 'coordinator'
  return <Dialog title="Add accounts" close={close} wide>
    <form onSubmit={save}>
      <div className="pair">
        <label>Account type<select name="role"><option value="student">Student</option>{coordinator && <option value="faculty">Faculty</option>}</select></label>
        <label>Section<select name="section" defaultValue={me.section}>{(coordinator ? sections : [me.section]).map(s => <option key={s}>{s}</option>)}</select></label>
      </div>
      <label>One person per line: roll number, name<textarea rows={10} className="monospace" required value={text}
        onChange={e => setText(e.target.value)} placeholder={'25011A0501, Student Name\n25011A0502, Student Name'}/></label>
      <small>Up to 80 at a time. You can paste two columns straight from a spreadsheet.</small>
      {error && <div role="alert" className="danger">{error}</div>}
      <button className="primary" disabled={pending}>{pending ? 'Creating accounts…' : 'Create accounts'} <ArrowRight/></button>
    </form>
  </Dialog>
}

export function Accounts({ state, notify }) {
  const { me } = state
  const [roster, setRoster] = useState(null)
  const [issued, setIssued] = useState(null)
  const [adding, setAdding] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  // Returns an error message, or nothing on success.
  async function run(action, data) {
    try {
      const next = await account(action, data)
      setRoster(next.roster)
      if (next.issued) setIssued(next.issued)
    } catch (error) { return message(error) }
  }
  useEffect(() => { run('roster').then(error => error && notify(error, true)) }, [])
  async function apply() {
    setBusy(true)
    const error = await run(confirm.action, { id:confirm.user.id, ...(confirm.action === 'access' && { disabled:!confirm.user.disabled }) })
    setBusy(false)
    setConfirm(null)
    if (error) notify(error, true)
  }
  const shown = (roster || []).filter(u => [u.id, u.name, u.section, u.role].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const status = u => u.disabled ? 'Disabled' : u.mustChange ? 'Waiting for first sign-in' : 'Active'
  return <main className="page">
    <div className="page-title"><h1>Accounts</h1><button className="primary" onClick={() => setAdding(true)}><UserPlus/>Add accounts</button></div>
    <div className="tools"><span className="muted">{me.role === 'coordinator' ? 'Students and faculty, all sections' : 'Students in ' + me.section}</span>
      <SearchBox value={search} onChange={setSearch} placeholder="Find account"/></div>
    <div className="records">
      {shown.map(u => <div className="record account-row" key={u.id}>
        <div className="record-main"><span><b>{u.name}</b><small>{u.id} · {u.role} · {u.section}</small></span></div>
        <span className={u.disabled ? 'danger' : u.mustChange ? 'warn' : 'success'}>{status(u)}</span>
        <small>{u.lastLoginAt ? 'Last sign-in ' + format(u.lastLoginAt) : 'Never signed in'}</small>
        <div className="row"><IconButton title={'Reset password for ' + u.id} onClick={() => setConfirm({ action:'reset', user:u })}><KeyRound/></IconButton>
          <IconButton title={(u.disabled ? 'Enable ' : 'Disable ') + u.id} onClick={() => setConfirm({ action:'access', user:u })}>{u.disabled ? <UserCheck/> : <UserX/>}</IconButton></div>
      </div>)}
      {!shown.length && <p className="blank">{roster ? 'No accounts found.' : 'Loading accounts…'}</p>}
    </div>
    {adding && <Enroll me={me} run={run} close={() => setAdding(false)}/>}
    {confirm && <Dialog title={confirm.action === 'reset' ? 'Reset password?' : confirm.user.disabled ? 'Enable account?' : 'Disable account?'} close={() => setConfirm(null)}>
      <p>{confirm.user.name} ({confirm.user.id}) {confirm.action === 'reset' ? 'will be signed out and need the new temporary password.' :
        confirm.user.disabled ? 'will be able to sign in again.' : 'will be signed out and blocked. Their work is kept.'} This is recorded in the audit log.</p>
      <div className="end"><button onClick={() => setConfirm(null)}>Cancel</button><button className="primary" disabled={busy} onClick={apply}>Confirm</button></div>
    </Dialog>}
    {issued && !adding && <Issued issued={issued} close={() => setIssued(null)}/>}
  </main>
}
