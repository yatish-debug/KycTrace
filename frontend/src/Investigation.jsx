import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { api } from './api'
import Flow from './Flow'
import './investigation.css'

const statuses = ['Open', 'In review', 'Escalated', 'Closed']
const fmt = n => n.toLocaleString('en-IN')
const pct = n => n == null ? 'N/A' : (100 * n).toFixed(3) + '%'
const choices = { source: 'Source positive', destination: 'Destination positive', both: 'Both positive',
  negative: 'Both negative', source_negative: 'Source negative', destination_negative: 'Destination negative', ignore: 'Exclude' }

export function CaseEditor({ detail }) {
  const [status, setStatus] = useState(detail.case?.status || 'Open')
  const [notes, setNotes] = useState(detail.case?.notes || '')
  const [message, show] = useState(detail.case ? 'Saved ' + detail.case.updated : '')
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    try {
      const row = await api.saveCase(detail.account_id, { status, notes, session: detail.session })
      show('Saved ' + row.updated)
    } catch (err) { show(err.message) }
    finally { setBusy(false) }
  }
  return <details className="review">
    <summary>Case notes & review status</summary>
    <select disabled={busy} aria-label="Review status" value={status} onChange={e => { setStatus(e.target.value); show('Unsaved changes') }}>
      {statuses.map(s => <option key={s}>{s}</option>)}
    </select>
    <textarea disabled={busy} rows={4} maxLength={4000} aria-label="Analyst notes" placeholder="Evidence, uncertainty and next steps"
      value={notes} onChange={e => { setNotes(e.target.value); show('Unsaved changes') }} />
    <button className="btn" disabled={busy} onClick={save}>Save case</button>
    <small role="status" className="font-mono">{message}</small>
    <small>In memory until clear, replacement or restart. Export saved notes before leaving.</small>
  </details>
}

function Validation({ data, refresh }) {
  const [file, setFile] = useState(null)
  const [report, setReport] = useState(null)
  const [mapping, setMapping] = useState(data.mapping || {})
  const [busy, setBusy] = useState(false)
  const [error, show] = useState('')
  async function check(input, rules) {
    show('')
    setBusy(true)
    try {
      const next = await api.validate(data.session, input, rules)
      setReport(next)
      if (!input && rules) await refresh()
    } catch (e) { show(e.message) }
    finally { setBusy(false) }
  }
  useEffect(() => { check(null) }, [])
  function change(input) {
    setFile(input)
    setReport(null)
    setMapping(input ? {} : data.mapping || {})
    check(input)
  }
  const m = report?.metrics
  const c = m?.confusion_matrix
  return <>
    <h3>Account graph validation</h3>
    <p>Check the active file or test a separate labeled CSV / JSON with the same schema. For PaySim, Elliptic and IEEE-CIS ZIPs use Benchmark Lab.</p>
    <div className="work-actions">
      <label className="btn">Select test file<input className="sr-only" type="file" accept=".csv,.json" disabled={busy}
        onChange={e => { if (e.target.files.length) change(e.target.files[0]); e.target.value = '' }} /></label>
      {file && <button disabled={busy} className="btn" onClick={() => change(null)}>Back to active graph</button>}
    </div>
    {busy && <p role="status">Checking data…</p>}
    {error && <div role="alert" className="error">{error}</div>}
    {report && <>
      <h3>{file ? 'Separate test' : 'Active graph'} · <code>{report.filename}</code></h3>
      <div className="checks">{Object.entries({ Accounts: report.total_accounts, Transactions: report.total_transfers,
        Devices: report.total_devices, Beneficiaries: report.total_beneficiaries, 'Missing labels': report.missing_labels,
        'Duplicate IDs': report.duplicates, 'Nonpositive amounts': report.nonpositive,
        ...(file ? { 'Repeated transactions': report.overlap, 'Shared account IDs': report.shared_accounts } : {}) })
        .map(([key,value]) => <span key={key}>{key}<strong>{fmt(value)}</strong></span>)}</div>
      {file ? <p>Uses active thresholds and an anomaly model fitted on the active graph. Shared accounts limit independence. Confirm the file was never used for tuning.</p>
        : <p>Default binary labels apply to both endpoints. Use the data dictionary to confirm roles. Changing labels updates evaluation only.</p>}
      <p>Unassigned endpoints stay unknown. A positive takes precedence over negative labels for the same account.</p>
      {Object.entries(report.labels).filter(([key]) => key).map(([key,count]) =>
        <label className="role-map" key={key}><code>{key} · {fmt(count)} rows</code>
          <select value={mapping[key] ?? ''} disabled={busy} onChange={e => {
            setMapping({ ...mapping, [key]: e.target.value })
            setReport({ ...report, metrics: null })
          }}>
            <option value="">Choose label meaning</option>
            {Object.entries(choices).map(([value,name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>)}
      {report.has_labels && <button className="btn primary" disabled={busy} onClick={() => check(file, mapping)}>
        {file ? 'Evaluate separate file' : 'Apply mapping to live metrics'}</button>}
      {m && <div className="checks">{Object.entries({ Evaluated: report.evaluated, Positive: report.positives,
        Precision: pct(m.precision), Recall: pct(m.recall), FPR: pct(m.fpr), TP: c.tp, FP: c.fp, TN: c.tn, FN: c.fn })
        .map(([key,v]) => <span key={key}>{key}<strong>{v}</strong></span>)}</div>}
    </>}
  </>
}

function Directory({ data, page, selected, go }) {
  const [query, search] = useState('')
  const [limit, more] = useState(25)
  const [mine, filter] = useState(page === 'Beneficiaries' && !!selected)
  const cases = Object.entries(data.cases).map(([id,row]) => ({ ...row, members:[id] })).sort((a,b) => b.updated.localeCompare(a.updated))
  const rows = page === 'Cases' ? cases : page === 'Rings' ? data.groups : data.shared
  const matching = rows.filter(row => (!mine || row.members.includes(selected)) && JSON.stringify(row).toLowerCase().includes(query.toLowerCase()))
  return <>
    <h3>{page === 'Rings' ? 'Potential coordinated rings' : page} · <code>{matching.length}</code></h3>
    <p>{page === 'Rings' ? 'Representative directed cycles of 3–5 accounts, ranked by High count, mean risk and internal volume. Paths close at the first account. Transfers may occur out of order.'
      : page === 'Cases' ? 'Open an account to edit saved notes and review status.' : 'Two or more source accounts recorded the same beneficiary ID. Shared recipients can be legitimate.'}</p>
    <div className="work-actions">
      <input type="search" placeholder="Search IDs or status" value={query} onChange={e => search(e.target.value)} />
      {selected && <button className="btn" onClick={() => filter(!mine)}>{mine ? 'Show all' : 'Only ' + selected}</button>}
    </div>
    {!matching.length && <p>No matching records.</p>}
    {matching.slice(0,limit).map((row,i) => <article key={i}>
      {page === 'Rings' ? <>
        <strong>High <code>{row.flagged}/{row.members.length}</code> · Mean risk <code>{row.mean}</code> · Internal volume <code>{fmt(row.volume)}</code></strong>
        <small><code>{row.transfers}</code> transfers · Shared devices <code>{row.devices.join(', ') || '—'}</code> · Shared beneficiaries <code>{row.beneficiaries.join(', ') || '—'}</code></small>
      </> : page === 'Cases' ? <><strong>{row.status} · <time>{row.updated}</time></strong><p>{row.notes}</p></> :
        <strong><code>{row.id}</code> · <code>{row.members.length}</code> accounts</strong>}
      <div className="members">{row.members.map(id => <button key={id} onClick={() => go(id)}>{id}</button>)}</div>
    </article>)}
    {limit < matching.length && <button className="btn" onClick={() => more(limit+25)}>Show more</button>}
  </>
}

export function Investigation({ page, open, selected, select, refresh }) {
  const ref = useRef(null)
  const [data, setData] = useState(null)
  const [error, show] = useState('')
  useEffect(() => {
    ref.current.showModal()
    api.investigations().then(setData).catch(e => show(e.message))
  }, [])
  function go(id) { select(id); open('') }
  return <dialog className="card investigation" ref={ref} onCancel={() => open('')} aria-label="Investigation tools">
    <div className="report-head"><h2>Investigation tools</h2><button aria-label="Close investigation" onClick={() => open('')}><X /></button></div>
    <div className="work-actions">
      {['Rings','Beneficiaries','Cases','Validate', ...(selected ? ['Money flow'] : [])].map(name =>
        <button className={page === name ? 'btn primary' : 'btn'} key={name} onClick={() => open(name)}>{name}</button>)}
    </div>
    {error || (!data ? 'Loading…' : <>
      <div className="guardrail">{data.disclaimer}</div>
      {page === 'Validate' ? <Validation {...{data, refresh}} /> : page === 'Money flow' ? <Flow {...{ selected, go }} />
        : <Directory key={page} {...{data, page, selected, go}} />}
    </>)}
  </dialog>
}
