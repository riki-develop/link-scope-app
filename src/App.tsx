import { type FormEvent, useMemo, useState } from 'react'
import { BATCH_SIZE, MAX_LINKS, type CheckResult, type Extraction, type LinkState, type ScanResponse } from './types'
import { downloadCsv } from './lib/csv'

const STATE_LABEL: Record<LinkState, string> = {
  alive: '正常',
  redirect: '転送',
  forbidden: 'アクセス制限',
  dead: 'リンク切れ',
  server: 'サーバーエラー',
  timeout: 'タイムアウト',
  error: '判定不能',
}

class RetryableError extends Error {}

async function post<T>(path: string, body: object, timeout: number): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const message = data?.error ?? `検査APIエラー（HTTP ${response.status}）`
    if (response.status >= 500) throw new RetryableError(message)
    throw new Error(message)
  }
  return data
}

async function extractPage(url: string) {
  const request = () => post<Extraction>('/api/scan', { url }, 60000)
  try {
    return await request()
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof RetryableError)) throw error
    await new Promise(resolve => setTimeout(resolve, 1000))
    return request()
  }
}

function App() {
  const [targetUrl, setTargetUrl] = useState('')
  const [result, setResult] = useState<ScanResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [count, setCount] = useState(0)

  const summary = useMemo(() => {
    if (!result) return null
    const counts = { alive: 0, redirect: 0, forbidden: 0, dead: 0, server: 0, timeout: 0, error: 0 }
    for (const link of result.links) counts[link.state]++
    return counts
  }, [result])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setResult(null)
    setLoading(true)
    try {
      const page = await extractPage(targetUrl)
      setCount(page.links.length)
      setResult({ ...page, links: [] })
      for (let i = 0; i < page.links.length; i += BATCH_SIZE) {
        const batch = page.links.slice(i, i + BATCH_SIZE)
        const urls = batch.map(link => link.url)
        let checks: CheckResult[]
        try {
          checks = await post<CheckResult[]>('/api/check', { urls }, 15000)
          if (batch.some((link, index) => checks[index]?.url !== link.url)) throw new Error()
        } catch {
          checks = urls.map(url => ({
            url, state: 'error', error: '検査APIから結果を取得できませんでした。',
            initialStatus: null, finalStatus: null, responseTimeMs: null, redirectTo: null,
          }))
        }
        const rows = batch.map((link, index) => ({ ...link, ...checks[index] }))
        setResult(prev => prev && { ...prev, links: [...prev.links, ...rows] })
      }
    } catch (err) {
      setError(err instanceof DOMException && err.name === 'TimeoutError'
        ? 'ページの読み込みがタイムアウトしました。'
        : err instanceof Error ? err.message : 'ページを取得できませんでした。')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="app-shell">
      <section className="hero">
        <p className="eyebrow">WEB QA TOOL</p>
        <h1>LinkScope</h1>
        <p className="lead">
          公開ページのURLを入力すると、リンク切れや転送先を確認できます。
        </p>

        <form className="scan-form" onSubmit={handleSubmit}>
          <label htmlFor="target-url">ページURL</label>
          <div className="input-row">
            <input
              id="target-url"
              disabled={loading}
              type="url"
              required
              placeholder="https://example.com"
              value={targetUrl}
              onChange={(event) => setTargetUrl(event.target.value)}
            />
            <button type="submit" disabled={loading}>
              {loading ? (result ? '検査中…' : '読み込み中…') : 'スキャン'}
            </button>
          </div>
        </form>

        {error && <p className="error-message">{error}</p>}
      </section>

      {result && summary && (
        <section className="results">
          <div className="results-header">
            <div>
              <p className="eyebrow">SCAN RESULT</p>
              <h2 aria-live="polite">{result.links.length} / {count} 件を処理{loading ? '中' : '済み'}</h2>
              {result.truncated && <p className="notice">先頭 {MAX_LINKS} 件が検査対象です。</p>}
            </div>
            <button className="secondary-button" disabled={!result.links.length} onClick={() => downloadCsv(result)}>
              CSVを保存
            </button>
          </div>

          <div className="summary-grid">
            {Object.entries(summary).map(([key, count]) => (
              <div className="summary-card" key={key}>
                <span>{STATE_LABEL[key as LinkState]}</span>
                <strong>{count}</strong>
              </div>
            ))}
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>判定</th>
                  <th>URL</th>
                  <th>種別</th>
                  <th>HTTP</th>
                  <th>応答時間</th>
                </tr>
              </thead>
              <tbody>
                {result.links.map((link, index) => (
                  <tr key={`${link.url}-${index}`}>
                    <td>
                      <span className={`status status--${link.state}`}>
                        {STATE_LABEL[link.state]}
                      </span>
                    </td>
                    <td className="url-cell">
                      <a href={link.url} target="_blank" rel="noreferrer">
                        {link.url}
                      </a>
                      {link.text && <small>{link.text}</small>}
                      {link.redirectTo && <small>→ {link.redirectTo}</small>}
                      {link.error && <small>{link.error}</small>}
                    </td>
                    <td>{link.type === 'internal' ? '内部' : '外部'}</td>
                    <td>
                      {link.initialStatus ?? '—'}
                      {link.finalStatus &&
                        link.finalStatus !== link.initialStatus &&
                        ` → ${link.finalStatus}`}
                    </td>
                    <td>
                      {link.responseTimeMs != null
                        ? `${link.responseTimeMs} ms`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  )
}

export default App
