import { useState } from 'react'
import { ExternalLink } from 'lucide-react'

const reports = [
  { year: 2021, lakh: 2.6, crore: 551 },
  { year: 2022, lakh: 6.9, crore: 2290 },
  { year: 2023, lakh: 13.1, crore: 7465 },
  { year: 2024, lakh: 24, crore: 22848 },
  { year: 2025, lakh: 28, crore: 22931 },
]

export default function Landscape() {
  const [unit, setUnit] = useState('lakh')
  const max = Math.max(...reports.map(row => row[unit]))
  const latest = reports.at(-1)
  const previous = reports.at(-2)
  return <section className="research">
    <h1>RBI Fraud Landscape</h1>
    <p>Digital payment frauds reported to India’s National Cyber Crime Reporting Portal (NCRP).</p>
    <div className="figures">
      {['lakh', 'crore'].map(key => <button key={key} className="card" aria-pressed={unit === key} onClick={() => setUnit(key)}>
        <time>{latest.year}</time> · {key === 'lakh' ? 'Reported cases' : 'Amount involved'}
        <strong>{key === 'crore' && '₹'}{latest[key].toLocaleString('en-IN')} {key}</strong>
        <code>{((latest[key] / previous[key] - 1) * 100).toFixed(2)}%</code> increase over <time>{previous.year}</time>
      </button>)}
    </div>
    <div className="card report">
      <h2>{unit === 'lakh' ? 'Reported cases by year' : 'Amount involved by year'}</h2>
      {reports.map(row => <div className="barline" key={row.year}>
        <time>{row.year}</time>
        <div><div style={{ width: row[unit] / max * 100 + '%' }} /></div>
        <code>{unit === 'crore' && '₹'}{row[unit].toLocaleString('en-IN')} {unit}</code>
      </div>)}
      <p>These national figures cover digital payments across channels. The amounts represent reported involvement and may differ from final losses. Changes use the published rounded figures.</p>
    </div>
    <a href="https://rbi.org.in/SCRIPTS/PublicationsView.aspx?id=23810" target="_blank" rel="noreferrer">
      RBI discussion paper · <time>9 April 2026</time> · Paragraph xi <ExternalLink size={14} />
    </a>
  </section>
}
