import { FormEvent, useMemo, useState } from 'react'
import type { LinkState, ScanMode, ScanResponse } from './types'
import { downloadCsv } from './lib/csv'

const STATE_LABEL: Record<LinkState, string> = {
  alive: 'Alive',
  redirect: 'Redirect',
  forbidden: 'Forbidden',
  dead: 'Dead',
  error: 'Error',
}

const MODE_DESCRIPTION: Record<ScanMode, string> = {
  html: 'Fast scan of the HTML returned by the server.',
  browser: 'Runs Chromium and scans the JavaScript-rendered DOM.',
}

function App() {
  const [targetUrl, setTargetUrl] = useState('')
  const [mode, setMode] = useState<ScanMode>('html')
  const [result, setResult] = useState<ScanResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const summary = useMemo(() => {
    if (!result) return null
    return result.links.reduce(
      (acc, link) => {
        acc[link.state] += 1
        return acc
      },
      { alive: 0, redirect: 0, forbidden: 0, dead: 0, error: 0 },
    )
  }, [result])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()

    setError('')
    setResult(null)
    setLoading(true)

    try {
      const endpoint = mode === 'browser' ? '/api/scan-browser' : '/api/scan'
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url: targetUrl }),
      })

      const text = await response.text()

      if (!text) {
        throw new Error(
          `API returned an empty response. HTTP status: ${response.status}`,
        )
      }

      let data: ScanResponse & { error?: string }

      try {
        data = JSON.parse(text)
      } catch {
        throw new Error(
          `API returned invalid JSON. HTTP status: ${response.status}`,
        )
      }

      if (!response.ok) {
        throw new Error(data.error ?? `Scan failed. HTTP ${response.status}`)
      }

      setResult(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unexpected error.')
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
          Scan every link on a webpage and check where it leads.
        </p>

        <form className="scan-form" onSubmit={handleSubmit}>
          <fieldset className="mode-picker" disabled={loading}>
            <legend>Scan mode</legend>
            <div className="mode-options">
              {(['html', 'browser'] as ScanMode[]).map((scanMode) => (
                <label
                  className={`mode-option ${mode === scanMode ? 'mode-option--active' : ''}`}
                  key={scanMode}
                >
                  <input
                    type="radio"
                    name="scan-mode"
                    value={scanMode}
                    checked={mode === scanMode}
                    onChange={() => setMode(scanMode)}
                  />
                  <span>
                    <strong>{scanMode === 'html' ? 'HTML' : 'Browser'}</strong>
                    <small>{MODE_DESCRIPTION[scanMode]}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <label htmlFor="target-url">Page URL</label>
          <div className="input-row">
            <input
              id="target-url"
              type="url"
              required
              placeholder="https://example.com"
              value={targetUrl}
              onChange={(event) => setTargetUrl(event.target.value)}
            />
            <button type="submit" disabled={loading}>
              {loading
                ? mode === 'browser'
                  ? 'Rendering…'
                  : 'Scanning…'
                : 'Scan'}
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
              <div className="result-title-row">
                <h2>{result.total} links found</h2>
                <span className="mode-badge">
                  {result.mode === 'browser' ? 'Browser DOM' : 'HTML'}
                </span>
              </div>
              {result.truncated && (
                <p className="notice">
                  Only the first 150 unique links were checked.
                </p>
              )}
              {result.mode === 'browser' && (
                <p className="result-note">
                  Browser mode preserves URL fragments to match the rendered DOM more closely.
                </p>
              )}
            </div>
            <button className="secondary-button" onClick={() => downloadCsv(result)}>
              Export CSV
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
                  <th>Status</th>
                  <th>URL</th>
                  <th>Type</th>
                  <th>HTTP</th>
                  <th>Time</th>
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
                    <td>{link.type}</td>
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
