import { useEffect, useState } from 'react'
import { Download, ExternalLink, FileArchive, LoaderCircle } from 'lucide-react'
import { api } from './api'

const sources = {
  paysim: ['PaySim', 'Simulated mobile money', 'datasets/ealaxi/paysim1', 'step', 'Transaction type, amount, opening balances and the difference between sender balance and amount. Fraud is the positive class.'],
  elliptic: ['Elliptic', 'Bitcoin transaction graph', 'datasets/ellipticco/elliptic-data-set', 'time step', 'Local features and incoming and outgoing edge counts within each completed time step. Illicit nodes are positive. Unknown nodes contribute to topology only.'],
  ieee: ['IEEE-CIS', 'Online payment fraud', 'competitions/ieee-fraud-detection/data', 'relative second', 'Training transactions joined to device type by transaction ID. Uses amount, product, card, address, distance, count and time features. Fraud is positive. Competition test files are excluded.'],
}
const number = n => n.toLocaleString('en-IN')
const rate = n => n == null ? 'N/A' : (n > 0 && n < 0.00001 ? +(100 * n).toPrecision(2) : (100 * n).toFixed(3)) + '%'

function Report({ result, unit }) {
  const stats = { Precision: rate(result.precision), Recall: rate(result.recall), 'False-alert rate': rate(result.fpr) }
  const counts = { ...result.coverage, Training: result.train, Holdout: result.test,
    ...(result.train_end != null ? { 'Training positives': result.train_positive, 'Holdout positives': result.test_positive, Features: result.feature_count } : {}) }
  return <div className="card report">
    <div className="report-head">
    <h2>Last successful holdout results</h2>
      <a className="btn" download={result.dataset + '-benchmark.json'}
        href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(result, null, 2))}>
        <Download /> Report JSON
      </a>
    </div>
    <p><code>{result.filename}</code> · Holdout starts at {unit} <code>{number(result.boundary)}</code></p>
    {result.train_end != null && <p>Schema and binary targets validated · Last training {unit} <code>{number(result.train_end)}</code> · First test {unit} <code>{number(result.test_start)}</code>. Source authenticity is unverified.</p>}
    <dl className="rates">{Object.entries(stats).map(([name, value]) =>
      <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    <div className="breakdown">
      <dl>{Object.entries(counts).map(([name, value]) =>
        <div key={name}><dt>{name}</dt><dd>{number(value)}</dd></div>)}</dl>
      <table>
        <thead><tr><th>Actual</th><th>Predicted +</th><th>Predicted −</th></tr></thead>
        <tbody>
          <tr><th>Positive</th><td>TP {number(result.tp)}</td><td>FN {number(result.fn)}</td></tr>
          <tr><th>Negative</th><td>FP {number(result.fp)}</td><td>TN {number(result.tn)}</td></tr>
        </tbody>
      </table>
    </div>
    {Object.values(stats).includes('N/A') && <p>N/A means the denominator is zero.</p>}
  </div>
}

export default function Lab({ visible }) {
  const [dataset, select] = useState('paysim')
  const [results, setResults] = useState({})
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [name, domain, url, unit, description] = sources[dataset]
  useEffect(() => {
    if (!visible || busy) return
    let current = true
    api.benchmarks().then(data => current && setResults(data)).catch(err => current && setError(err.message))
    return () => { current = false }
  }, [visible, busy])

  async function run(file) {
    setError('')
    setBusy(file ? 'Running ' + name + '…' : 'Clearing…')
    try {
      if (file) {
        const report = await api.benchmark(dataset, file)
        setResults(previous => ({ ...previous, [dataset]: report }))
      } else setResults(await api.clearBenchmarks())
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }
  if (!visible) return null
  return <section className="research">
    <div className="report-head">
      <h1>Benchmark Lab</h1>
      {!!Object.keys(results).length && <button className="btn" disabled={!!busy} onClick={() => run()}>Clear lab results</button>}
    </div>
    <p>Run transaction benchmarks locally. The analyst graph, scores and thresholds stay unchanged.</p>
    <div className="figures">
      {Object.entries(sources).map(([key, [title, subtitle]]) =>
        <button key={key} className="card" aria-pressed={dataset === key} disabled={!!busy}
          onClick={() => { select(key); setError('') }}>
          <b>{title}</b>{subtitle}
          {results[key] && <span>Results available</span>}
        </button>)}
    </div>
    <div className="card report">
      <div className="report-head">
        <h2>{domain}</h2>
        <a href={'https://www.kaggle.com/' + url} target="_blank" rel="noreferrer">Kaggle source <ExternalLink size={14} /></a>
      </div>
      <p>{description}</p>
      <div className="lab-actions">
        <label className="btn primary">
          {busy ? <LoaderCircle className="animate-spin" /> : <FileArchive />}
          {busy || 'Run ' + name + ' ZIP'}
          <input className="sr-only" type="file" accept=".zip" disabled={!!busy} onChange={event => {
            const file = event.target.files[0]
            if (file) run(file)
            event.target.value = ''
          }} />
        </label>
        <span role="status">{busy ? 'Processing locally. Keep this tab open.' : 'Select the original archive. Only aggregate results stay in memory.'}</span>
      </div>
      {error && <div role="alert" className="error">{error}</div>}
    </div>
    {!busy && results[dataset] && <Report result={results[dataset]} unit={unit} />}
    <p>Independent decision tree · Train before the <code>80th</code> percentile of labeled timestamps and test from that point onward. This evaluates transaction classification separately from live account detection.</p>
  </section>
}
