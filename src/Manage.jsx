import { useState } from 'react'
import { ArrowRight, Pencil, Timer, Undo2, XCircle } from 'lucide-react'
import { dueFor } from '../server/client'
import { Dialog, format, future, submitted } from './components'
import { SearchBox, instant } from './Course'

const local = date => new Date(Date.parse(date) + 330 * 60000).toISOString().slice(0, 16)
// Inputs drop seconds. Keep the exact original unless the time was changed.
const chosen = (value, original) => !value || value === local(original) ? original : instant(value)

function Edit({ state, item, save, pending, close }) {
  // A practice item is one day of a series. Edit the series itself.
  const [original] = useState({ ...item, ...item.series })
  const practice = original.kind === 'practice'
  const begun = state.counts ? state.counts[item.id]?.total > 0 : state.attempts.some(a => a.assignmentId === item.id)
  const fixed = practice ? !future(original) : begun
  function submit(e) {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    save('edit', { revision:original.revision || 0, title:data.title.trim(),
      opensAt:chosen(data.opensAt, original.opensAt), dueAt:chosen(data.dueAt, original.dueAt) }, 'Assignment updated.')
  }
  return <Dialog title="Edit assignment" close={close} wide>
    <form onSubmit={submit}>
      <label>Title<input name="title" maxLength={120} defaultValue={original.title} required={!practice} placeholder="Use each problem’s title"/></label>
      <div className="pair">
        <label>Opens (IST)<input name="opensAt" type="datetime-local" defaultValue={local(original.opensAt)} disabled={fixed} required/></label>
        <label>Due (IST)<input name="dueAt" type="datetime-local" defaultValue={local(original.dueAt)} required/></label>
      </div>
      {fixed && <small>The opening time is fixed because this assignment has started.</small>}
      <small>The problem, type and section stay the same. To change those, withdraw this and post a new assignment.</small>
      <div className="end"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={pending}>Save changes <ArrowRight/></button></div>
    </form>
  </Dialog>
}

function ExtraTime({ item, rows, save, pending, close }) {
  const [selected, setSelected] = useState([])
  const [search, setSearch] = useState('')
  const [base] = useState(() => new Date(Math.max(Date.now(), Date.parse(item.dueAt))))
  const [due, setDue] = useState(() => local(new Date(+base + 30 * 60000).toISOString()))
  const shown = rows.filter(({ user }) => (user.name + ' ' + user.id).toLowerCase().includes(search.trim().toLowerCase()))
  const removable = selected.some(id => dueFor(item, id) !== item.dueAt)
  return <Dialog title="Extra time" close={close} wide>
    <form onSubmit={e => { e.preventDefault(); save('extend', { studentIds:selected, dueAt:instant(due) }, 'Extra time given.') }}>
      <small>Class deadline: {format(item.dueAt)} IST. Students see only their own deadline.</small>
      <SearchBox value={search} onChange={setSearch} placeholder="Find student for extra time"/>
      <div className="issued">{shown.map(({ user, done, extra, own }) => <label className="check extra" key={user.id}>
        <input type="checkbox" disabled={done} checked={selected.includes(user.id)}
          onChange={e => setSelected(e.target.checked ? [...selected, user.id] : selected.filter(id => id !== user.id))}/>
        <span>{user.name} · {user.id}<small>{done ? 'Already submitted' : extra ? 'Has until ' + format(own.dueAt) : ''}</small></span>
      </label>)}{!shown.length && <p className="blank">No students found.</p>}</div>
      <div className="row">{[[15, '+15 min'], [30, '+30 min'], [60, '+1 hour'], [1440, '+1 day']].map(([minutes, label]) =>
        <button type="button" key={label} onClick={() => setDue(local(new Date(+base + minutes * 60000).toISOString()))}>{label}</button>)}</div>
      <label>New deadline (IST)<input type="datetime-local" required value={due} onChange={e => setDue(e.target.value)}/></label>
      <div className="end">
        {removable && <button type="button" disabled={pending} onClick={() => save('extend', { studentIds:selected, dueAt:null }, 'Extra time removed.')}>Remove extra time</button>}
        <button className="primary" disabled={pending || !selected.length}>Give extra time{selected.length > 0 && ' (' + selected.length + ')'}</button>
      </div>
    </form>
  </Dialog>
}

export default function Manage({ state, item, rows, act, notify }) {
  const [dialog, setDialog] = useState('')
  const [pending, setPending] = useState(false)
  const close = () => setDialog('')
  async function save(action, data, message) {
    setPending(true)
    const next = await act(action, { assignmentId:item.id, ...data })
    setPending(false)
    if (next) { close(); notify(message) }
  }
  const started = rows.filter(r => r.attempt && !submitted(r.attempt)).length
  const props = { state, item, rows, save, pending, close }
  return <div className="end manage">
    {item.withdrawn ? <button className="secondary" disabled={pending} onClick={() => save('withdraw', { withdrawn:false }, 'Assignment restored.')}><Undo2/>Restore</button> : <>
      <button className="secondary" onClick={() => setDialog('edit')}><Pencil/>Edit</button>
      {item.kind !== 'practice' && <button className="secondary" onClick={() => setDialog('extra')}><Timer/>Extra time</button>}
      <button className="secondary" onClick={() => setDialog('withdraw')}><XCircle/>Withdraw</button></>}
    {dialog === 'edit' && <Edit {...props}/>}
    {dialog === 'extra' && <ExtraTime {...props}/>}
    {dialog === 'withdraw' && <Dialog title="Withdraw assignment?" close={close}>
      <p>Students will no longer see {item.title}{item.kind === 'practice' && ' or any other day in this series'}. Their saved work is kept, and you can restore it here.</p>
      {started > 0 && <p className="warn">{started === 1 ? '1 student is' : started + ' students are'} working on it now.</p>}
      <div className="end"><button onClick={close}>Cancel</button><button className="primary" disabled={pending} onClick={() => save('withdraw', { withdrawn:true }, 'Assignment withdrawn.')}>Withdraw now</button></div>
    </Dialog>}
  </div>
}
