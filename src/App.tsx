import { type FormEvent, useRef, useState } from 'react'
import { MAX_LINKS, type LinkState, type ScanResponse } from './types'
import { downloadCsv } from './lib/csv'
import { scan } from './lib/scan'

const labels: Record<LinkState, string> = {
  dead: 'リンク切れ',
  server: 'サーバーエラー',
  timeout: 'タイムアウト',
  forbidden: 'アクセス制限',
  error: '判定不能',
  redirect: '転送',
  alive: '正常',
}

function Results({ result, phase }: { result: ScanResponse, phase: string }) {
  const { links, total, missingAnchors = [], skippedFrames = 0 } = result
  const counts = { dead: 0, server: 0, timeout: 0, forbidden: 0, error: 0, redirect: 0, alive: 0 }
  for (const link of links) counts[link.state]++
  const ordered = Object.keys(labels) as LinkState[]
  const rows = [...links].sort((a, b) => ordered.indexOf(a.state) - ordered.indexOf(b.state))
  return (
    <section className="results" aria-label="検査結果">
      <div className="result-head">
        <h2 aria-live="polite">{phase} <small>{total > 0 && `${links.length} / ${total} 件`}</small></h2>
        {links.length > 0 && <button className="secondary" onClick={() => downloadCsv(result)}>↓ CSVを保存</button>}
      </div>
      {total > 0 ? <progress value={links.length} max={total} aria-label="検査の進捗" /> :
        <p>検査できるリンクが見つかりませんでした。ログインや操作の後に表示されるリンクは取得できない場合があります。</p>}
      {result.buttonCount > 0 && (
        <aside className="button-note">
          <strong>ページ内に{result.buttonCount}個のbutton要素があります。</strong>
          ボタンを押したときの画面遷移は、手動でご確認ください。
        </aside>
      )}
      {result.truncated && <p>先頭 {MAX_LINKS} 件を検査対象にしています。</p>}
      {skippedFrames > 0 && <p>{skippedFrames} 件のフレームからリンクを取得できませんでした。</p>}
      {missingAnchors.length > 0 && (
        <details className="warning">
          <summary>ページ内の移動先が見つかりません（{missingAnchors.length} 件）</summary>
          <ul>{missingAnchors.map(hash => <li key={hash}>{hash}</li>)}</ul>
        </details>
      )}
      {links.length > 0 && <>
        <div className="summary">
          {ordered.map(state => (
            <div key={state} className={state}>
              <span>{labels[state]}</span><strong>{counts[state]}</strong>
            </div>
          ))}
        </div>
        <table>
          <thead><tr><th>判定</th><th>リンク先</th><th>種別</th><th>HTTP</th><th>応答時間</th></tr></thead>
          <tbody>
            {rows.map(link => (
              <tr key={link.url}>
                <td><span className={`badge ${link.state}`}>{labels[link.state]}</span></td>
                <td className="destination">
                  <a href={link.url} target="_blank" rel="noreferrer">{link.url}</a>
                  {link.text && <small>{link.text}</small>}
                  {link.redirectTo && <small>→ {link.redirectTo}</small>}
                  {link.error && <small className="error-text">{link.error}</small>}
                </td>
                <td>{link.type === 'internal' ? '内部' : '外部'}</td>
                <td className="http">
                  {link.initialStatus ?? '—'}
                  {link.finalStatus && link.finalStatus !== link.initialStatus && ` → ${link.finalStatus}`}
                </td>
                <td>{link.responseTimeMs != null ? `${link.responseTimeMs} ms` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>}
    </section>
  )
}

export default function App() {
  const [targetUrl, setTargetUrl] = useState('')
  const [result, setResult] = useState<ScanResponse | null>(null)
  const [active, setActive] = useState<AbortController | null>(null)
  const [error, setError] = useState('')
  const [stopped, setStopped] = useState(false)
  const help = useRef<HTMLDialogElement>(null)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (active) return
    const controller = new AbortController()
    setActive(controller)
    setStopped(false)
    setResult(null)
    setError('')
    try {
      await scan(targetUrl.trim(), controller.signal, setResult)
    } catch (err) {
      if (controller.signal.aborted) setStopped(true)
      else setError(err instanceof Error ? err.message : 'ページを取得できませんでした。')
    } finally {
      setActive(null)
    }
  }

  const phase = active ? '検査中' : stopped || error ? '検査を中断しました' : '検査完了'
  return (
    <>
      <header>
        <div className="brand">
          <img src="/favicon.svg" width="36" height="36" alt="" />
          LinkScope
        </div>
        <button className="help" onClick={() => help.current?.showModal()}><span aria-hidden="true">?</span>使い方</button>
      </header>
      <main className={result ? 'compact' : ''}>
        <section className="hero">
          <h1>リンク切れをチェック</h1>
          <p>公開ページのリンクをまとめて検査し、リンク切れや転送先を確認できます。</p>
          <form onSubmit={handleSubmit}>
            <span className="chain" aria-hidden="true" />
            <input aria-label="ページURL" disabled={!!active} type="url" required placeholder="https://example.com" autoComplete="url"
              value={targetUrl} onChange={event => setTargetUrl(event.target.value)} />
            {active ? <button type="button" key="stop" className="stop" onClick={() => active.abort()}>停止</button> :
              <button type="submit" key="start">スキャン <span aria-hidden="true">→</span></button>}
          </form>
          {error ? <p className="error-text" role="alert">{error}</p> :
            <div className="hint" role="status">
              {active && !result ? 'ページを読み込み、リンクを探しています…' :
                stopped && !result ? '読み込みを停止しました。' : `1ページあたり最大${MAX_LINKS}件・CSV保存対応`}
            </div>}
        </section>
        {result && <Results result={result} phase={phase} />}
      </main>
      <dialog ref={help} aria-labelledby="guide">
        <h2 id="guide">LinkScopeの使い方</h2>
        <p>公開ページのURLを入力して「スキャン」を押します。リンクを4件ずつ検査し、リンク切れを先頭に表示します。</p>
        <p>404・410は「リンク切れ」、500番台は「サーバーエラー」です。アクセス制限やタイムアウトの場合は、リンク先を開いて確認してください。</p>
        <p>クリックが必要なボタンやログイン後のページは対象外です。「CSVを保存」で検査済みの結果をダウンロードできます。</p>
        <button className="secondary" onClick={() => help.current?.close()}>閉じる</button>
      </dialog>
    </>
  )
}
