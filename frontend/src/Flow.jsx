import { useEffect, useMemo, useState } from 'react'
import { sankey, sankeyLeft, sankeyLinkHorizontal } from 'd3-sankey'
import { api } from './api'

const money = n => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function Diagram({ links, go }) {
  const [focus, setFocus] = useState(null)
  const layout = useMemo(() => {
    const nodes = new Map()
    const layers = {}
    function add(layer, id) {
      const key = layer + '/' + id
      if (!nodes.has(key)) {
        nodes.set(key, { key, id })
        layers[layer] = (layers[layer] || 0) + 1
      }
      return key
    }
    const edges = links.map(e => ({
      source: add(e.step,e.source), target: add(e.step+1,e.target), value: e.attributed, event: e,
    }))
    const width = Math.max(740, Object.keys(layers).length * 170)
    const height = Math.max(240, 38 * Math.max(...Object.values(layers)))
    const graph = sankey().nodeId(d => d.key).nodeAlign(sankeyLeft).nodeWidth(10).nodePadding(24)
      .extent([[12,14],[width-12,height-14]])({ nodes: [...nodes.values()], links: edges })
    return { ...graph, width, height }
  }, [links])
  return <>
    <div className="flow-scroll">
      <svg viewBox={'0 0 ' + layout.width + ' ' + layout.height}
        style={{ width:'100%', minWidth:layout.width * 0.84 }} aria-label="Money flow Sankey">
        {layout.links.map((link,i) => <path key={i} d={sankeyLinkHorizontal()(link)}
          fill="none" stroke={focus === link.event ? 'var(--color-high)' : 'var(--color-muted)'}
          strokeOpacity={focus === link.event ? 1 : 0.32} strokeWidth={Math.max(1,link.width)}
          onPointerEnter={() => setFocus(link.event)} onClick={() => setFocus(link.event)}>
          <title>{link.event.txn_id} · {money(link.value)}</title>
        </path>)}
        {layout.nodes.map(n => <g key={n.key} onClick={() => go(n.id)}>
          <rect x={n.x0} y={n.y0} width={10} height={Math.max(2,n.y1-n.y0)} fill="var(--color-accent)" />
          <text x={n.x0 + (n.x0 > layout.width/2 ? -5 : 15)} y={(n.y0+n.y1)/2+4}
            textAnchor={n.x0 > layout.width/2 ? 'end' : 'start'}>{n.id}</text>
        </g>)}
      </svg>
    </div>
    <small>Hover a band for the transfer. Select an account to inspect it.</small>
    {focus && <code>{focus.txn_id} · {focus.source} → {focus.target} · {money(focus.attributed)}</code>}
    <div className="flow-scroll"><table>
      <thead><tr><th>Step</th><th>Time UTC / transaction</th><th>From → To</th><th>Transfer</th><th>Band amount</th></tr></thead>
      <tbody>{links.map((e,i) => <tr key={i} onMouseEnter={() => setFocus(e)} aria-selected={focus === e}>
        <td>{e.step}</td><td>{e.timestamp}<br/>{e.txn_id}</td>
        <td>{e.source} → {e.target}</td><td>{money(e.amount)}</td><td>{money(e.attributed)}</td>
      </tr>)}</tbody>
    </table></div>
  </>
}

export default function Flow({ selected, go }) {
  const [seed, choose] = useState('')
  const [hops, depth] = useState(3)
  const [data, set] = useState(null)
  const [error, show] = useState('')
  const [mode, switchTo] = useState('Observed')
  useEffect(() => {
    let active = true
    set(null)
    show('')
    const request = mode === 'Observed' ? api.replay(selected).then(rows => ({
      links: rows.filter(r => r.amount > 0 && r.source !== r.target && [r.source,r.target].includes(selected))
        .map(r => ({ ...r, step: r.target === selected ? 0 : 1, attributed: r.amount })),
    })) : api.trail(selected, seed, hops)
    request.then(result => { if (active) set(result) }).catch(e => { if (active) show(e.message) })
    return () => { active = false }
  }, [selected, seed, hops, mode])
  return <>
    <h3>Money flow · <code>{selected}</code></h3>
    <div className="work-actions">{['Observed','FIFO estimate'].map(name =>
      <button key={name} className={mode === name ? 'btn primary' : 'btn'} onClick={() => { set(null); switchTo(name) }} disabled={mode === name}>{name}</button>)}</div>
    {mode === 'Observed' ? <p>Positive incoming and outgoing transfers across the full file, excluding self-transfers. Band width shows amount. The two sides are independent.</p> :
      <><p>First-in, first-out estimate using recorded positive transfers only. Older credits are spent first. No opening balances are known. Same-time credits become available after debits, ordered by transaction ID. These estimates cannot establish ownership or exact provenance.</p>
        {data?.incoming?.length > 0 && <div className="work-actions">
          <select aria-label="Incoming transfer" value={data.seed} onChange={e => choose(e.target.value)}>
            {data.incoming.map(r => <option key={r.txn_id} value={r.txn_id}>{r.timestamp} · {r.txn_id} · {money(r.amount)}</option>)}
          </select>
          <select aria-label="Onward hops" value={hops} onChange={e => depth(Number(e.target.value))}>
            {[1,2,3,4,5,6].map(n => <option key={n} value={n}>{n} onward</option>)}
          </select></div>}
        {data?.links.length === 1 && <p>No onward allocation found within the recorded history.</p>}
      </>}
    {error || (!data ? 'Loading…' : data.links.length ? <Diagram key={mode + data.seed + hops} links={data.links} go={go} /> : 'No eligible transfers.')}
  </>
}
