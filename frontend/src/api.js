const base = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')

function accountPath(id) {
  return '/accounts/' + encodeURIComponent(id)
}

async function request(path, { method = 'GET', data, file, params, download, signal } = {}) {
  const url = new URL(base + '/api' + path, window.location.origin)
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value != null && value !== '') url.searchParams.set(key, value)
  }
  const options = { method, cache: 'no-store', signal }
  if (data instanceof FormData) options.body = data
  else if (file) {
    options.body = new FormData()
    options.body.append('file', file)
  } else if (data) {
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(data)
  }
  let response
  try {
    response = await fetch(url, options)
  } catch {
    throw new Error('Unable to reach the KycTrace server. Check the connection and try again.')
  }
  if (!response.ok) {
    const { detail } = await response.json().catch(() => ({}))
    const message = Array.isArray(detail) ? detail.map(item => item.msg).join(' ') : detail
    throw new Error(message || 'Request failed (' + response.status + ').')
  }
  if (!download) return response.json()
  const disposition = response.headers.get('Content-Disposition') || ''
  const name = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  return { blob: await response.blob(), filename: name ? decodeURIComponent(name) : download }
}

async function compressUpload(file, limit) {
  if (!limit || file.size < 128 * 1024 || file.size > limit || !globalThis.CompressionStream) return file
  try {
    const stream = file.stream().pipeThrough(new CompressionStream('gzip'))
    const blob = await new Response(stream).blob()
    if (blob.size < file.size) return new File([blob], file.name, { type: 'application/gzip' })
  } catch {
    return file
  }
  return file
}

export const api = {
  investigations: () => request('/investigations'),
  trail: (id, seed, hops) => request(accountPath(id) + '/trail', { params: { seed, hops } }),
  saveCase: (id, data) => request(accountPath(id) + '/case', { method: 'POST', data }),
  validate: (session, file, mapping) => {
    const data = new FormData()
    data.append('session', session)
    if (file) data.append('file', file)
    if (mapping) data.append('mapping', JSON.stringify(mapping))
    return request('/validation', { method: 'POST', data })
  },
  benchmarks: () => request('/benchmarks'),
  benchmark: (dataset, file) => request('/benchmarks/' + dataset, { method: 'POST', file }),
  clearBenchmarks: () => request('/benchmarks', { method: 'DELETE' }),
  health: () => request('/health'),
  status: () => request('/graph/status', { params: { workspace: true } }),
  schema: () => request('/config/schema'),
  saveSchema: data => request('/config/schema', { method: 'POST', data }),
  thresholds: () => request('/config/thresholds'),
  saveThresholds: data => request('/config/thresholds', { method: 'POST', data }),
  upload: async (file, limit) => request('/graph/upload', {
    method: 'POST', file: await compressUpload(file, limit), params: { workspace: true },
  }),
  clear: () => request('/graph/clear', { method: 'DELETE' }),
  alerts: (params, signal) => request('/alerts', { params, signal }),
  detail: (id, signal) => request(accountPath(id) + '/detail', { signal }),
  subgraph: (id, hops = 1, signal) => request(accountPath(id) + '/subgraph', { params: { hops }, signal }),
  replay: (id, signal) => request(accountPath(id) + '/replay', { signal }),
  metrics: () => request('/metrics'),
  exportBrief: id => request(accountPath(id) + '/export/brief', { download: 'kyctrace.md' }),
  exportGraph: (id, format = 'graphml', hops = 2) => request(accountPath(id) + '/export/graph', {
    params: { format, hops }, download: 'kyctrace.' + format,
  }),
}
