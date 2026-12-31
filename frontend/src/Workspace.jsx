import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  CircleAlert, Download, FileSearch, ListFilter, LoaderCircle, Maximize,
  Network, Pause, Play, Search, ShieldCheck,
} from 'lucide-react'
import { api } from './api'
import './workspace.css'
import { Investigation, CaseEditor } from './Investigation'

const AccountGraph = lazy(() => import('./AccountGraph'))
const amount = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const fetchQueue = (search, severity, signal) => api.alerts({ search, severity }, signal)
const fetchDetail = (id, _, signal) => api.detail(id, signal)
const fetchReplay = (id, _, signal) => api.replay(id, signal)

function Evidence({ text }) {
  return text.split(/(\d+(?:\.\d+)?%?)/g).map((part, index) =>
    index % 2 ? <span className="font-mono" key={index}>{part}</span> : part)
}

function useResource(load, first, second, delay = 0, version = 0) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const key = JSON.stringify([first, second, attempt, version])
  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      try {
        const data = await load(first, second, signal)
        if (!signal.aborted) setResult({ key, data })
      } catch (err) {
        if (!signal.aborted) setResult({ key, error: err.message })
      }
    }, delay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [load, first, second, delay, key])
  return { ...(result?.key === key ? result : {}), retry: () => setAttempt(v => v + 1) }
}

function Pending({ error, retry }) {
  return error ? (
    <div className="panel-empty" role="alert">
      <CircleAlert className="text-high" />{error}
      <button className="btn" onClick={retry}>Retry</button>
    </div>
  ) : <div className="panel-empty" role="status"><LoaderCircle className="animate-spin" />Loading…</div>
}

function Switch({ options, value, change, label, disabled }) {
  return (
    <div role="group" aria-label={label} className="switch">
      {options.map(option => (
        <button key={option} disabled={disabled} aria-pressed={value === option} onClick={() => change(option)}>
          {typeof option === 'number' ? <><span className="font-mono">{option}</span>-Hop</> : option}
        </button>
      ))}
    </div>
  )
}

const QueueRow = memo(function QueueRow({ row, active, select, current }) {
  return (
    <button className="queue-row" ref={active ? current : null}
      aria-pressed={active} onClick={() => select(row.account_id)}>
      <strong className="font-mono truncate" title={row.account_id}>{row.account_id}</strong>
      <span className="pill font-mono" data-severity={row.severity} aria-label={row.severity + ' risk score ' + row.risk_score}>
        {row.risk_score}/100
      </span>
      <span className="queue-reason truncate" title={row.top_reason}><Evidence text={row.top_reason} /></span>
      <span className="queue-disclaimer">{row.disclaimer}</span>
    </button>
  )
})

function RiskQueue({ selected, select, scoreVersion, open, queue }) {
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState('All')
  const query = useResource(queue ? null : fetchQueue, '', '', 0, scoreVersion)
  const accounts = queue ?? query.data
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    return accounts?.filter(row => (tab === 'All' || row.severity === tab) &&
      row.account_id.toLowerCase().includes(term))
  }, [accounts, search, tab])
  const [visible, setVisible] = useState(50)
  const limit = Math.max(visible, selected && rows ? rows.findIndex(row => row.account_id === selected) + 1 : 0)
  const current = useRef(null)
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' })
  }, [selected, rows])
  return (
    <section className="panel queue" aria-label="Prioritized Risk Queue">
      <div className="queue-tools">
        <h1><ListFilter />Prioritized Risk Queue
          {rows && <span className="queue-count font-mono">{number.format(rows.length)}</span>}
        </h1>
        <div className="work-actions">
          {['Rings','Cases','Validate'].map(name => <button className="btn" key={name} onClick={() => open(name)}>{name}</button>)}
        </div>
        <label className="account-search">
          <Search size={16} />
          <input className="font-mono" type="search" placeholder="Search account ID" aria-label="Search account ID"
            value={search} onChange={event => { setSearch(event.target.value); setVisible(50) }} />
        </label>
        <Switch options={['All', 'High', 'Medium', 'Safe']} value={tab} change={value => { setTab(value); setVisible(50) }} label="Filter by severity" />
      </div>
      {!rows ? <Pending {...query} /> : rows.length ? (
        <div className="queue-list" key={JSON.stringify([tab, search, scoreVersion])} onScroll={({ currentTarget: list }) => {
          if (limit < rows.length && list.scrollHeight - list.scrollTop - list.clientHeight < 500) setVisible(limit + 50)
        }}>
          {rows.slice(0, limit).map(row => (
            <QueueRow key={row.account_id} row={row} active={selected === row.account_id}
              select={select} current={current} />
          ))}
          {limit < rows.length && <button className="btn" onClick={() => setVisible(limit + 50)}>Show more accounts</button>}
        </div>
      ) : (
        <div className="panel-empty">
          <Search /> No matching accounts
          <button className="btn" onClick={() => { setSearch(''); setTab('All') }}>Reset filters</button>
        </div>
      )}
    </section>
  )
}

function transactionKey({ txn_id, source, target, timestamp, amount }) {
  return JSON.stringify([txn_id, source, target, timestamp, amount])
}

function visibleEvents(elements, events) {
  if (!events) return []
  const edges = new Map()
  for (const { data } of elements.edges) {
    if (data.edge_type !== 'transfer') continue
    const key = transactionKey(data)
    if (!edges.has(key)) edges.set(key, [])
    edges.get(key).push(data.id)
  }
  const timeline = []
  for (const event of events) {
    const edgeId = edges.get(transactionKey(event))?.pop()
    if (edgeId != null) timeline.push({ ...event, edgeId })
  }
  return timeline
}

function ReplayGraph({ elements, replay, selected, select, fit }) {
  const timeline = useMemo(() => visibleEvents(elements, replay.data), [elements, replay.data])
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const last = timeline.length - 1
  const active = timeline[index]
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      setIndex(previous => Math.min(previous + 1, last))
    }, 600)
    return () => clearInterval(timer)
  }, [playing, last])
  useEffect(() => {
    if (index >= last) setPlaying(false)
  }, [index, last])

  function toggle() {
    if (index === last) setIndex(0)
    setPlaying(value => !value)
  }

  return (
    <>
      <AccountGraph {...{ elements, selected, select, fit, active }} />
      <section className="replay" aria-label="Time replay">
        {replay.error ? <div role="alert">{replay.error} <button onClick={replay.retry}>Retry</button></div>
          : !replay.data ? 'Loading timeline…'
          : !active ? 'No transfer timeline available.'
          : <>
            <div className="replay-info">
              <h3>Time replay</h3>
              <span className="font-mono">{number.format(index + 1)} / {number.format(timeline.length)} txns</span>
            </div>
            <div className="transport">
              <button className="btn primary" disabled={!last} onClick={toggle}
                aria-label={playing ? 'Pause replay' : 'Play replay'}>
                {playing ? <Pause /> : <Play />}
              </button>
              <input aria-label="Transaction step" type="range" min="0" max={last} step="1"
                value={index} disabled={!last} aria-valuetext={active.txn_id + ' at ' + active.timestamp + ' UTC'}
                onChange={event => { setPlaying(false); setIndex(event.target.valueAsNumber) }} />
            </div>
            <div className="replay-info font-mono">
              <time dateTime={active.timestamp + 'Z'}>{active.timestamp.replace('T', ' ')} UTC</time>
              <span className="truncate" title={active.txn_id}>{active.txn_id}</span>
            </div>
          </>}
      </section>
    </>
  )
}

function GraphPanel({ selected, select, scoreVersion }) {
  const [hops, setHops] = useState(1)
  const fit = useRef(null)
  const query = useResource(selected ? api.subgraph : null, selected, hops, 0, scoreVersion)
  const replay = useResource(selected ? fetchReplay : null, selected)
  return (
    <section className="panel connections" aria-label="Connected-account graph">
      <div className="graph-tools">
        <h2><Network /><span className={selected ? 'font-mono truncate' : ''} title={selected || undefined}>
          {selected || 'Connections'}
        </span></h2>
        <Switch options={[1, 2]} value={hops} change={setHops} label="Graph distance" disabled={!selected} />
        <button className="btn" disabled={!query.data} onClick={() => fit.current?.()}><Maximize />Fit</button>
      </div>
      {!selected ? <div className="panel-empty"><Network />Select an account to view connections.</div>
        : query.data ? (
          <Suspense fallback={<Pending />}>
            <ReplayGraph key={JSON.stringify([selected, hops])} elements={query.data.elements} {...{ selected, select, fit, replay }} />
          </Suspense>
        ) : <Pending {...query} />}
      <div className="legend" aria-label="Graph legend">
        {['Account', 'High', 'Safe', 'Device', 'Beneficiary', 'Transfer', 'Suspicious'].map(name =>
          <span key={name}><i data-symbol={name} />{name}</span>)}
      </div>
    </section>
  )
}

function CaseExports({ selected }) {
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  async function download(format) {
    setPending(format)
    setError('')
    try {
      if (format === 'pdf') {
        const { exportPdf } = await import('./brief')
        return await exportPdf(selected)
      }
      const { blob, filename } = await (format === 'md' ? api.exportBrief(selected) : api.exportGraph(selected, format))
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch (err) {
      setError(err.message)
    } finally {
      setPending('')
    }
  }
  return (
    <div className="case-exports">
      {error && <div className="error" role="alert">{error}</div>}
      {Object.entries({ pdf: 'Case Brief PDF', md: 'Case Brief MD', graphml: 'Export GraphML', gexf: 'Export GEXF' }).map(([format, label]) =>
        <button className="btn" key={format} disabled={!!pending} onClick={() => download(format)}>
          {pending === format ? <LoaderCircle className="animate-spin" /> : format === 'md' && <Download />}
          {label}
        </button>)}
    </div>
  )
}

function AccountDetails({ selected, scoreVersion, open }) {
  const query = useResource(fetchDetail, selected, undefined, 0, scoreVersion)
  const detail = query.data
  if (!detail) return <Pending {...query} />
  const f = detail.features
  const safe = detail.severity === 'Safe'
  const reasons = safe ? detail.protective_reasons : detail.reasons
  const stats = [
    ['Total In', amount.format(f.total_in)],
    ['Total Out', amount.format(f.total_out)],
    ['Pass-Through', number.format(f.pass_through_ratio * 100) + '%'],
    ['Min Hop Delta', f.min_hop_delta_minutes == null ? '—' : number.format(f.min_hop_delta_minutes) + ' min'],
    ['Shared Devices', number.format(f.shared_device_ids.length)],
    ['Community Size', number.format(f.community_size)],
    ['Shared beneficiaries', number.format(detail.shared_beneficiaries.length)],
    ['Senders / recipients', f.fan_in_count + ' / ' + f.fan_out_count],
  ]
  return (
    <div className="detail-scroll" key={selected}>
      <div className="account-heading">
        <h2 className="font-mono">{detail.account_id}</h2>
        <span className="pill" data-severity={detail.severity}>{detail.severity}</span>
      </div>
      <div className="score-block">
        <div>Risk score<strong className="font-mono" data-severity={detail.severity}>
          {detail.risk_score}<small>/100</small>
        </strong></div>
        <dl>
          <div><dt>Rule score</dt><dd className="font-mono">{number.format(detail.rule_score)}</dd></div>
          <div><dt>ML score</dt><dd className="font-mono">{detail.ml_score == null ? 'N/A' : number.format(detail.ml_score)}</dd></div>
        </dl>
      </div>
      <div className="work-actions">
        <button className="btn primary" onClick={() => open('Money flow')}>Money flow</button>
        <button className="btn" onClick={() => open('Beneficiaries')}>Beneficiaries</button>
      </div>
      <h3>Key metrics</h3>
      <dl className="key-metrics">
        {stats.map(([title, value]) => <div key={title}><dt>{title}</dt><dd className="font-mono">{value}</dd></div>)}
      </dl>
      <section className={safe ? 'signals protective' : 'signals'}>
        <h3>{safe ? 'Why This Account Is Not Flagged' : 'Plain-Language Reasons'}</h3>
        <ul>{reasons.map((reason, i) => <li key={i}><Evidence text={reason} /></li>)}</ul>
      </section>
      <CaseEditor detail={detail} />
      <CaseExports selected={selected} />
    </div>
  )
}

function Inspector({ selected, scoreVersion, open }) {
  return (
    <aside className="panel inspector" aria-label="Account explanation">
      <div className="guardrail"><ShieldCheck size={18} />
        Potential risk indicator for human review only — not proof of wrongdoing.
      </div>
      {selected ? <AccountDetails {...{ selected, scoreVersion, open }} /> :
        <div className="panel-empty"><FileSearch />Select an account from the queue to inspect.</div>}
    </aside>
  )
}

export default function Workspace({ queue, scoreVersion, refresh }) {
  const [selected, select] = useState(null)
  const [page, open] = useState('')
  return (
    <div className="workspace">
      <RiskQueue {...{ selected, select, scoreVersion, open, queue }} />
      <GraphPanel {...{ selected, select, scoreVersion }} />
      <Inspector {...{ selected, scoreVersion, open }} />
      {page && <Investigation {...{ selected, select, page, open, refresh }} />}
    </div>
  )
}
