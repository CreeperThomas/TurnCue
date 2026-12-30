// 离线版只供调用方注入可信的内存替身，禁止默认联网。
export function provider({ kind, model, cap }, token, fetcher) {
  if (typeof fetcher !== 'function' || fetcher === globalThis.fetch ||
      typeof token !== 'string' || !token.trim() ||
      typeof model !== 'string' || !model.trim()) {
    throw Error('unconfigured')
  }

  return {
    kind,
    cap,
    async run(payload, id) {
      const response = await fetcher('http://127.0.0.1:43191/v1/run', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({ kind, model, cap, id, payload })
      })
      if (!response.ok) throw Error('provider')
      const { actual, value } = await response.json()
      return { actual, value }
    }
  }
}

export async function synthesize(ask, text) {
  if (typeof text !== 'string' || !text || text.length > 120) return null
  try {
    const encoded = await ask('voice', { text })
    if (typeof encoded !== 'string' || encoded.length > 1400000) return null
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.length < 64 || bytes.length > 1000000) return null
    return bytes.toString('base64') === encoded ? bytes : null
  } catch {
    return null
  }
}
