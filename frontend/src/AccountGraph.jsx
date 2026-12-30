import { useEffect, useRef, useState } from 'react'
import cytoscape from 'cytoscape'

function graphRings(cy, root) {
  const rings = new Map([[root.id(), 0]])
  const direct = root.neighborhood().nodes()
  const distant = cy.nodes().difference(direct).difference(root)
  let ring = 0
  for (const group of [direct, distant]) {
    let remaining = 0
    group.forEach(n => {
      if (n.id() === root.id()) return
      if (!remaining) {
        ring += 1
        remaining = 6 * ring
      }
      rings.set(n.id(), ring)
      remaining -= 1
    })
  }
  return rings
}

function graphStyles(container) {
  const theme = getComputedStyle(container)
  const color = name => theme.getPropertyValue('--color-' + name).trim()
  const node = (name, width = 1) => ({
    'background-color': color('node-' + name),
    'border-color': color('node-' + name + '-border'),
    'border-width': width,
  })
  const line = name => ({
    'line-color': color('edge-' + name),
    'target-arrow-color': color('edge-' + name),
  })
  return [
    { selector: 'node', style: {
      ...node('normal'), shape: 'ellipse', width: 32, height: 32,
      label: 'data(label)', 'font-family': theme.getPropertyValue('--font-mono').trim(),
      'font-size': 15, 'min-zoomed-font-size': 9, color: color('accent'), 'text-valign': 'bottom',
      'text-margin-y': 6, 'text-wrap': 'ellipsis', 'text-max-width': 114,
      'text-background-color': color('surface'), 'text-background-opacity': 1,
      'text-background-padding': 2, 'overlay-opacity': 0,
    } },
    { selector: 'node[severity = "Safe"]', style: node('safe', 2) },
    { selector: 'node[?flagged], node[severity = "High"]', style: node('flagged', 2) },
    { selector: 'node[node_type = "device"]', style: { ...node('device'), shape: 'diamond', width: 34, height: 34 } },
    { selector: 'node[node_type = "beneficiary"]', style: {
      shape: 'hexagon', 'background-color': color('subtle'), 'border-color': color('muted'),
    } },
    { selector: 'node.focused', style: {
      width: 44, height: 44, 'font-weight': 700, 'font-size': 16,
      'outline-width': 1, 'outline-offset': 4, 'outline-color': color('accent'),
    } },
    { selector: 'edge', style: {
      ...line('normal'), width: 1.5, 'curve-style': 'bezier', 'target-arrow-shape': 'triangle',
      'arrow-scale': 0.85, 'overlay-opacity': 0,
    } },
    { selector: 'edge[?is_suspicious]', style: { ...line('suspicious'), width: 2.5 } },
    { selector: 'edge.indirect', style: { opacity: 0.42 } },
    { selector: 'edge.emphasis', style: { opacity: 1, 'z-index': 2 } },
    { selector: 'edge.future', style: { opacity: 0.15 } },
    { selector: 'edge.current', style: {
      ...line('replay'), opacity: 1, width: 5, 'arrow-scale': 1.2,
      'z-index': 10, 'z-index-compare': 'manual',
    } },
  ]
}

export default function AccountGraph({ elements, selected, select, fit, active }) {
  const container = useRef(null)
  const playback = useRef(null)
  const [hover, setHover] = useState(null)
  useEffect(() => {
    const canvas = container.current
    const cy = cytoscape({
      container: canvas, elements, style: graphStyles(canvas), layout: { name: 'preset' },
      boxSelectionEnabled: false, autounselectify: true, maxZoom: 4,
    })
    const root = cy.getElementById(selected)
    root.addClass('focused')
    cy.edges().difference(root.connectedEdges()).addClass('indirect')
    const transfers = cy.edges('[edge_type = "transfer"]').toArray().sort((a, b) =>
      a.data('timestamp').localeCompare(b.data('timestamp')))
    let elapsed = transfers.length
    let highlight
    playback.current = event => cy.batch(() => {
      highlight?.removeClass('current')
      while (elapsed && event && transfers[elapsed - 1].data('timestamp') > event.timestamp) {
        transfers[--elapsed].addClass('future')
      }
      while (elapsed < transfers.length && (!event || transfers[elapsed].data('timestamp') <= event.timestamp)) {
        transfers[elapsed++].removeClass('future')
      }
      highlight = event && cy.getElementById(event.edgeId)
      highlight?.addClass('current')
    })
    const rings = graphRings(cy, root)
    const dense = rings.size > 24
    cy.layout({
      name: 'concentric', fit: false, animate: false, minNodeSpacing: dense ? 24 : 76,
      concentric: n => -rings.get(n.id()),
      levelWidth: () => 1,
    }).run()
    const reset = () => {
      cy.resize()
      cy.fit(cy.elements(), canvas.clientWidth < 400 ? 14 : 30)
      if (cy.zoom() > 1.35) {
        cy.zoom(1.35)
        cy.center()
      }
    }
    fit.current = reset
    const resize = new ResizeObserver(reset)
    resize.observe(canvas)
    reset()
    const account = 'node[node_type = "account"]'
    cy.on('tap', account, event => select(event.target.id()))
    cy.on('mouseover', 'node', ({ target }) => {
      if (target.data('node_type') === 'account') canvas.style.cursor = 'pointer'
      target.connectedEdges().addClass('emphasis')
      setHover(target.data('label'))
    })
    cy.on('mouseout', 'node', ({ target }) => {
      canvas.style.cursor = ''
      target.connectedEdges().removeClass('emphasis')
      setHover(null)
    })
    return () => {
      resize.disconnect()
      playback.current = null
      fit.current = null
      cy.destroy()
    }
  }, [elements, selected, select, fit])
  useEffect(() => {
    playback.current?.(active)
  }, [active, elements])
  return (
    <div className="graph-area">
      <div className="graph-canvas" ref={container} aria-label={'Connections for ' + selected} />
      {hover && <span className="graph-label font-mono">{hover}</span>}
    </div>
  )
}
