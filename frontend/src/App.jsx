import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpFromLine, CircleAlert, Columns3, Download,
  Flag, FolderOpen, Info, LoaderCircle, Pencil, ScanSearch, Target, Trash2,
  SlidersHorizontal, TriangleAlert, Upload, Users, X,
} from 'lucide-react'
import { api } from './api'
import Workspace from './Workspace'
import Landscape from './Landscape'
import Lab from './Lab'
import './research.css'

const required = ['txn_id', 'src_acct', 'dst_acct', 'amount', 'timestamp']
const count = value => value == null ? '—' : value.toLocaleString('en-IN')

function Header({ summary, busy, choose, edit, tune, clear, unavailable, view, setView }) {
  return (
    <header>
      <div className="nav frame">
        <div className="brand">
          <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
            <rect width="34" height="34" rx="9" fill="var(--color-accent)" />
            <path d="M9 10L16 17L25 8M16 17L9 25M16 17L25 24" stroke="var(--color-surface)" strokeWidth="2" />
            {[[9,10],[16,17],[25,8],[9,25],[25,24]].map(([x,y]) =>
              <circle key={y} cx={x} cy={y} r={y === 17 ? 3.5 : 2.4} fill="var(--color-surface)" />)}
          </svg>
          KycTrace
          <span>Graph Intelligence Console</span>
        </div>
        {view === 'Analyst Workspace' && <><div className="dataset" role="status">
          {summary ? <span className="file-badge font-mono" title={summary.filename}>{summary.filename}</span>
            : busy === 'sync' ? 'Checking dataset…' : unavailable ? 'Status unavailable' : 'No dataset loaded'}
        </div>
        <nav aria-label="Dataset controls">
          <button className="btn primary" disabled={!!busy || unavailable} onClick={choose}>
            {busy === 'upload' ? <LoaderCircle className="animate-spin" /> : <Upload />}
            {busy === 'upload' ? 'Uploading…' : 'Upload Dataset'}
          </button>
          <button className="btn" disabled={!!busy || unavailable} onClick={edit}><Columns3 /> Schema</button>
          <button className="btn" disabled={!!busy || unavailable} onClick={tune}><SlidersHorizontal /> Thresholds</button>
          {summary && <button className="btn" disabled={!!busy} onClick={clear}><Trash2 /> Clear</button>}
        </nav></>}
      </div>
      <div className="sections frame">
        {['Analyst Workspace', 'RBI Fraud Landscape', 'Benchmark Lab'].map(name =>
          <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>)}
      </div>
    </header>
  )
}

function Metrics({ summary, metrics }) {
  const rate = value => !metrics ? '—' : value == null ? 'N/A' : (value * 100).toFixed(1) + '%'
  const items = [
    [Users, 'Total Accounts', count(summary?.total_accounts)],
    [Flag, 'Flagged (High)', count(metrics?.total_flagged)],
    [Target, 'Precision', rate(metrics?.precision)],
    [ScanSearch, 'Recall', rate(metrics?.recall)],
    [TriangleAlert, 'False-Alert Rate (FPR)', rate(metrics?.fpr)],
  ]
  return (
    <section className="metrics" aria-label="Dataset metrics">
      <dl className="frame">
        {items.map(([Icon, title, value]) => (
          <div key={title}>
            <dt><Icon />{title}</dt>
            <dd className="font-mono">{value}
              {value === 'N/A' && <span className="hint" tabIndex={0}>
                <Info size={14} />
                <span role="tooltip">{metrics.has_labels ? 'This rate has a zero denominator.' : 'No ground-truth labels were found in this dataset.'}</span>
              </span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function ErrorMessage({ message }) {
  return message && <div className="error" role="alert"><CircleAlert size={18} />{message}</div>
}

function SchemaDialog({ schema, close, saved }) {
  const ref = useRef(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  async function submit(event) {
    event.preventDefault()
    setSaving(true)
    try {
      saved(await api.saveSchema(Object.fromEntries(new FormData(event.currentTarget))))
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }
  return (
    <dialog ref={ref} className="card" aria-labelledby="schema-title" onCancel={event => {
      event.preventDefault()
      if (!saving) close()
    }}>
      <form onSubmit={submit}>
        <div className="flex items-center justify-between">
          <h2 id="schema-title">Column schema</h2>
          <button type="button" aria-label="Close" disabled={saving} onClick={close}><X size={20} /></button>
        </div>
        <p>Match each field to a header in your next upload.</p>
        {Object.entries(schema).map(([key, value]) => (
          <label key={key}>
            <span><code>{key}</code>{!required.includes(key) && <small>Optional</small>}</span>
            <input className="font-mono" name={key} defaultValue={value} required readOnly={saving} />
          </label>
        ))}
        <ErrorMessage message={error} />
        <div className="actions">
          <button type="button" className="btn" onClick={close} disabled={saving}>Cancel</button>
          <button className="btn primary" disabled={saving}>{saving ? 'Saving…' : 'Save schema'}</button>
        </div>
      </form>
    </dialog>
  )
}

const thresholdFields = [
  ['high_risk_min', 'High risk minimum', 100],
  ['medium_risk_min', 'Medium risk minimum', 100],
  ['pass_through_ratio_min', 'Minimum pass-through ratio', 1],
  ['rapid_hop_minutes', 'Rapid hop window (minutes)'],
]

function ThresholdDialog({ close, saved }) {
  const ref = useRef(null)
  const [values, setValues] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    let live = true
    api.thresholds().then(data => {
      if (live) setValues(data)
    }).catch(err => {
      if (live) setError(err.message)
    })
    return () => {
      live = false
      dialog.close()
    }
  }, [])

  async function submit(event) {
    event.preventDefault()
    const changes = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, Number(value)]))
    if (changes.medium_risk_min >= changes.high_risk_min) return setError('High risk must start above medium risk.')
    if (changes.rapid_hop_minutes <= 0) return setError('Enter a positive rapid hop window.')
    setError('')
    setSaving(true)
    try {
      await api.saveThresholds(changes)
      await saved()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <dialog className="card thresholds" ref={ref} aria-labelledby="threshold-title" onCancel={event => {
      event.preventDefault()
      if (!saving) close()
    }}>
      <form onSubmit={submit}>
        <div className="flex items-center justify-between">
          <h2 id="threshold-title">Risk thresholds</h2>
          <button type="button" aria-label="Close" disabled={saving} onClick={close}><X size={20} /></button>
        </div>
        <p>Saving updates future uploads and re-scores the active dataset.</p>
        {values ? thresholdFields.map(([key, label, max]) => (
          <label key={key}>
            <span>{label}</span>
            <input type="number" min="0" max={max} step="any" name={key} required readOnly={saving} defaultValue={values[key]} />
          </label>
        )) : !error && <span role="status">Loading thresholds…</span>}
        <ErrorMessage message={error} />
        <div className="actions">
          <button type="button" className="btn" disabled={saving} onClick={close}>Cancel</button>
          <button className="btn primary" disabled={!values || saving}>{saving ? 'Saving…' : 'Save thresholds'}</button>
        </div>
      </form>
    </dialog>
  )
}

function UploadArt() {
  return (
    <svg viewBox="0 0 220 86" width="220" height="86" fill="none" aria-hidden="true" className="art">
      {[false,true].map(right => (
        <g key={String(right)} transform={right ? 'translate(220 0) scale(-1 1)' : undefined}>
          <path d="M89 41H64L50 25H28M64 41L48 58H12M48 58L38 71" stroke="var(--color-border)" strokeWidth="1.5" />
          {[[28,25],[64,41],[12,58],[38,71]].map(([x,y]) =>
            <circle key={x} cx={x} cy={y} r="3" stroke="var(--color-border)" fill="var(--color-surface)" strokeWidth="1.5" />)}
          <path d="M16 36h8m-4-4v8M56 10h6m-3-3v6" stroke="var(--color-muted)" strokeLinecap="round" />
        </g>
      ))}
      {['CSV','JSON'].map((type,i) => (
        <g key={type} transform={i ? 'rotate(13 110 70) translate(111 9)' : 'rotate(-13 110 70) translate(63 9)'}>
          <path d="M6 0H33L47 14V54Q47 60 41 60H6Q0 60 0 54V6Q0 0 6 0Z" fill="var(--color-surface)" stroke="var(--color-muted)" strokeWidth="1.5" />
          <path d="M33 0V10Q33 14 37 14H47" stroke="var(--color-muted)" strokeWidth="1.5" />
          <text x="23" y="32" textAnchor="middle" className="font-mono" fontSize="12" fontWeight="700" fill="var(--color-accent)">{type}</text>
          <path d="M10 40H36M10 46H29" stroke="var(--color-border)" strokeWidth="2" />
        </g>
      ))}
      <circle cx="110" cy="65" r="18" fill="var(--color-accent)" stroke="var(--color-app)" strokeWidth="3" />
      <ArrowUpFromLine x="101" y="56" size={18} color="var(--color-surface)" />
    </svg>
  )
}

function TestDatasetDownload() {
  return (
    <div className="test-download">
      <a className="btn" href="https://drive.usercontent.google.com/download?id=16uJq74wnxiLhRMJml9z_eTB09Otu4uQk&export=download&confirm=t"
        download="transactions_10000.csv" rel="noreferrer">
        <Download aria-hidden="true" /> Download test dataset
      </a>
      <div>
        <code>transactions_10000.csv</code> · <span className="font-mono">1.5 MB</span>
        <div>Upload the downloaded CSV to try the demo.</div>
      </div>
    </div>
  )
}

function UploadCard({ schema, choose, upload, edit, busy, error }) {
  const [drag, setDrag] = useState(false)
  return (
    <section className="card upload-card">
      <h1>Upload your dataset</h1>
      <p>Import a CSV or JSON file to analyze transaction patterns and account risk.</p>
      <button type="button" className={'dropzone' + (drag ? ' dragging' : '')}
        onClick={choose} disabled={!!busy}
        onDragOver={event => { event.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={event => {
          event.preventDefault()
          setDrag(false)
          if (!busy) upload(event.dataTransfer.files)
        }}>
        <UploadArt />
        <strong>{busy === 'upload' ? 'Analyzing transactions…' : 'Drag and drop your file here'}</strong>
        <span className="btn"><FolderOpen /> Browse files</span>
      </button>
      <ErrorMessage message={error} />
      <TestDatasetDownload />
      <div className="column-heading">
        <h2><Columns3 size={16} /> Required columns</h2>
        <button onClick={edit} disabled={!!busy || !schema}><Pencil size={14} /> Edit schema</button>
      </div>
      <div className="columns">
        {schema ? required.map(key => <code key={key}>{schema[key]}</code>) : 'Loading column names…'}
      </div>
    </section>
  )
}

export default function App() {
  const [view, setView] = useState('Analyst Workspace')
  const analyst = view === 'Analyst Workspace'
  const input = useRef(null)
  const [schema, setSchema] = useState(null)
  const [modal, setModal] = useState(false)
  const [summary, setSummary] = useState(null)
  const gzipLimit = useRef(0)
  const [queue, setQueue] = useState(null)
  const [metrics, setMetrics] = useState(null)
  const [busy, setBusy] = useState('sync')
  const [error, setError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [version, setVersion] = useState(0)
  const [revision, setRevision] = useState(0)
  const [scoreVersion, setScoreVersion] = useState(0)

  useEffect(() => {
    let active = true
    async function sync() {
      try {
        const [status, mapping] = await Promise.all([api.status(), api.schema()])
        if (!active) return
        setSchema(mapping)
        gzipLimit.current = status.gzip_limit ?? 0
        setQueue(status.queue?.map(row => ({ ...row, disclaimer: status.disclaimer })) ?? null)
        setSummary(status.summary ?? null)
        setMetrics(status.metrics ?? null)
        if (status.loaded && !status.metrics) {
          const scores = await api.metrics()
          if (active) setMetrics(scores)
        }
      } catch (err) {
        if (active) setSyncError(err.message)
      } finally {
        if (active) setBusy('')
      }
    }
    sync()
    return () => { active = false }
  }, [version])

  async function changeDataset(files) {
    if (busy) return
    if (files && (files.length !== 1 || !/\.(csv|json)$/i.test(files[0].name))) {
      setError('Select one CSV or JSON file.')
      return
    }
    setBusy(files ? 'upload' : 'clear')
    setError('')
    try {
      let next = null
      if (files) next = await api.upload(files[0], gzipLimit.current)
      else await api.clear()
      setSummary(next?.summary ?? next)
      setQueue(next?.queue?.map(row => ({ ...row, disclaimer: next.disclaimer })) ?? null)
      setRevision(value => value + 1)
      setSyncError('')
      setMetrics(next?.metrics ?? null)
      if (next && !next.metrics) {
        try {
          setMetrics(await api.metrics())
        } catch (err) {
          setSyncError(err.message)
        }
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const choose = () => input.current.click()
  const edit = () => setModal('schema')
  async function thresholdsSaved() {
    if (summary) {
      try {
        setMetrics(await api.metrics())
        setQueue(null)
        setScoreVersion(value => value + 1)
      } catch (err) {
        setMetrics(null)
        setSyncError(err.message)
      }
    }
    setModal(false)
  }
  return (
    <div className={analyst && summary && !syncError ? 'shell analyzing' : 'shell'}>
      <input type="file" hidden ref={input} accept=".csv,.json" onChange={event => {
        if (event.target.files.length) changeDataset([...event.target.files])
        event.target.value = ''
      }} />
      <Header {...{ summary, busy, choose, edit, view, setView }} tune={() => setModal('thresholds')} unavailable={!!syncError} clear={() => changeDataset()} />
      {view === 'RBI Fraud Landscape' && <Landscape />}
      <Lab visible={view === 'Benchmark Lab'} />
      {analyst && <Metrics {...{ summary, metrics }} />}
      {analyst && summary && !syncError && <ErrorMessage message={error} />}
      <main hidden={!analyst}>
        {syncError ? <section className="card upload-card">
          <ErrorMessage message={syncError} />
          <TestDatasetDownload />
          <button className="btn mt-4" onClick={() => {
            setSyncError('')
            setBusy('sync')
            setVersion(v => v + 1)
          }}>Retry connection</button>
        </section> : busy === 'sync' ? <LoaderCircle className="animate-spin text-muted" aria-label="Loading" />
          : summary ? <Workspace key={revision} queue={queue} scoreVersion={scoreVersion} refresh={async () => setMetrics(await api.metrics())} />
          : <UploadCard {...{ schema, choose, edit, busy, error }} upload={changeDataset} />}
      </main>
      {(!summary || !analyst) && <footer><Info size={15} />Reference benchmarks (PaySim, Elliptic, IEEE-CIS) are for method validation only — not real Indian UPI records.</footer>}
      {modal === 'thresholds' && <ThresholdDialog close={() => setModal(false)} saved={thresholdsSaved} />}
      {modal === 'schema' && schema && <SchemaDialog schema={schema} close={() => setModal(false)} saved={next => {
        setSchema(next)
        setError('')
        setModal(false)
      }} />}
    </div>
  )
}
