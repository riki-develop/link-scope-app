import ipaddr from 'ipaddr.js'
import type { LinkState, CheckResult } from '../src/types'

export function publicUrl(value: string, base?: URL) {
  const url = new URL(value, base)
  const host = url.hostname.replace(/^\[|\]$|\.$/g, '')
  const allowedHost = ipaddr.isValid(host)
    ? ipaddr.process(host).range() === 'unicast'
    : host.includes('.') && !/(^|\.)(localhost|local|internal|lan|home|arpa)$/i.test(host)
  if (!allowedHost || url.port || url.username || url.password || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error('公開ページの HTTP / HTTPS URL を指定してください。')
  }
  url.hash = ''
  return url
}

function classify(status: number, redirected: boolean): LinkState {
  if (status === 404 || status === 410) return 'dead'
  if (status === 401 || status === 403) return 'forbidden'
  if (status >= 500) return 'server'
  if (status < 200 || status >= 300) return 'error'
  return redirected ? 'redirect' : 'alive'
}

export async function checkLink(url: string): Promise<CheckResult> {
  const start = Date.now()
  const signal = AbortSignal.timeout(10000)
  let current = publicUrl(url)
  let initialStatus: number | null = null
  let finalStatus: number | null = null
  let state: LinkState = 'error'
  let error: string | null = null
  try {
    // One GET per hop, with one retry for temporary failures across the entire chain.
    let retried = false
    for (let hop = 0; hop <= 4; hop++) {
      const get = async () => {
        const response = await fetch(current, { redirect: 'manual', signal })
        await response.body?.cancel()
        return response
      }
      finalStatus = null
      let response = await get()
      if (!retried && [500, 502, 503, 504].includes(response.status) && !response.headers.has('retry-after')) {
        retried = true
        await new Promise(resolve => setTimeout(resolve, 600))
        response = await get()
      }
      initialStatus ??= response.status
      finalStatus = response.status
      const location = response.headers.get('location')
      if (!location || ![301, 302, 303, 307, 308].includes(response.status)) {
        state = classify(response.status, hop > 0)
        break
      }
      if (hop === 4) throw new Error('Redirect limit')
      current = publicUrl(location, current)
    }
  } catch {
    state = signal.aborted ? 'timeout' : 'error'
    error = signal.aborted ? '応答時間を超過しました。' : 'リンク先を確認できませんでした。'
  }
  return {
    url, state, error, initialStatus, finalStatus,
    redirectTo: current.href === url ? null : current.href,
    responseTimeMs: Date.now() - start,
  }
}
