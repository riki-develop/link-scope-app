import { memo, type FormEvent, useRef, useState } from 'react'
import { MAX_LINKS, PAGE_SIZE, type Scope, type CheckedLink, type LinkState, type ScanResponse } from './types'
import { downloadCsv } from './lib/csv'
import { checkLinks, extractPage, MAX_SCAN_RETRIES, needsReview, type RetryStatus, type Action, type Progress } from './lib/scan'

const labels: Record<LinkState, string> = {
  dead: 'リンク切れ',
  server: 'サーバーエラー',
  timeout: 'タイムアウト',
  forbidden: 'アクセス制限',
  error: '判定不能',
  redirect: '転送',
  alive: '正常',
}

const scopes = { all: 'すべて', internal: '内部のみ', external: '外部のみ' }
const ordered = Object.keys(labels) as LinkState[]
type Filter = 'all' | 'review' | LinkState
const filters = { all: 'すべて', review: '要確認', ...labels }
const max = MAX_LINKS.toLocaleString('ja-JP')

const ResultRow = memo(function ResultRow({ link }: { link: CheckedLink }) {
  return (
    <tr>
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
  )
})

interface ResultsProps {
  result: ScanResponse
  action: Action | null
  progress: Progress
  interrupted: boolean
  run: (action: Action) => void
}

function Results({ result, action, progress, interrupted, run }: ResultsProps) {
  const [filter, setFilter] = useState<Filter>('all')
  const { checked, missingAnchors, skippedFrames } = result
  const total = result.links.length
  const remaining = total - checked.length
  const counts = { all: checked.length, review: 0, dead: 0, server: 0, timeout: 0, forbidden: 0, error: 0, redirect: 0, alive: 0 }
  for (const link of checked) {
    counts[link.state]++
    if (needsReview(link)) counts.review++
  }
  const rows = [...checked].sort((a, b) => ordered.indexOf(a.state) - ordered.indexOf(b.state))
  const visible = rows.filter(link => filter === 'all' || (filter === 'review' ? needsReview(link) : link.state === filter))
  const retrying = action === 'retry'
  const phase = retrying ? '再検査中' : action ? '検査中' : interrupted ? '検査を中断しました'
    : remaining ? '続きがあります' : result.truncated ? '上限に到達しました' : '検査完了'
  return (
    <section className="results" aria-label="検査結果">
      <div className="source">{scopes[result.scope]} ・ {result.source}</div>
      <div className="result-head">
        <h2 aria-live="polite">{phase} <small>{retrying ? `${progress.done} / ${progress.total} 件` :
          `検出 ${result.truncated ? max + '件超' : total + '件'}　検査済み ${checked.length} 件　未検査 ${remaining} 件`}</small></h2>
        {!action && remaining > 0 && <div className="actions">
          <button className="secondary primary" onClick={() => run('next')}>続きの{Math.min(PAGE_SIZE, remaining)}件を検査</button>
          {remaining > PAGE_SIZE && <button className="secondary" onClick={() => run('all')}>残りすべてを検査</button>}
        </div>}
      </div>
      {total > 0 ? <progress value={retrying ? progress.done : checked.length} max={retrying ? progress.total : total} aria-label={retrying ? '再検査の進捗' : '検査の進捗'} /> :
        <p>対象のリンクが見つかりませんでした。検査対象の設定をご確認ください。ログインや操作の後に表示されるリンクは取得できない場合があります。</p>}
      {result.truncated && <p className="warning">検出数が上限を超えました。検査済み・未検査の件数と「残りすべて」は先頭{max}件が対象です。</p>}
      {result.buttonCount > 0 && (
        <aside className="button-note">
          <strong>ページ内に{result.buttonCount}個のbutton要素があります。</strong>
          ボタンを押したときの画面遷移は、手動でご確認ください。
        </aside>
      )}
      {skippedFrames > 0 && <p>{skippedFrames} 件のフレームからリンクを取得できませんでした。</p>}
      {missingAnchors.length > 0 && (
        <details className="warning">
          <summary>ページ内の移動先が見つかりません（{missingAnchors.length} 件）</summary>
          <ul>{missingAnchors.map(hash => <li key={hash}>{hash}</li>)}</ul>
        </details>
      )}
      {checked.length > 0 && <>
        <div className="summary" role="group" aria-label="判定で絞り込み">
          {(Object.keys(filters) as Filter[]).map(state => (
            <button key={state} className={state} aria-pressed={filter === state}
              onClick={() => setFilter(filter === state ? 'all' : state)}>
              <span>{filters[state]}</span><strong>{counts[state]}</strong>
            </button>
          ))}
        </div>
        <div className="result-head toolbar">
          <strong>{filters[filter]}（{visible.length}件）</strong>
          <div className="actions">
            {!action && counts.review > 0 &&
              <button className="secondary" onClick={() => run('retry')}>要確認 {counts.review}件を再検査</button>}
            <button className="secondary" disabled={!visible.length} onClick={() => downloadCsv(visible)}>↓ 表示中のCSVを保存</button>
          </div>
        </div>
        {visible.length === 0 ? <p role="status">該当する検査結果はありません。</p> : <table>
          <thead><tr><th>判定</th><th>リンク先</th><th>種別</th><th>HTTP</th><th>応答時間</th></tr></thead>
          <tbody>
            {visible.map(link => (
              <ResultRow key={link.url} link={link} />
            ))}
          </tbody>
        </table>}
      </>}
    </section>
  )
}

export default function App() {
  const [targetUrl, setTargetUrl] = useState('')
  const [scope, setScope] = useState<Scope>('all')
  const [action, setAction] = useState<Action | null>(null)
  const [progress, setProgress] = useState<Progress>({ done: 0, total: 0 })
  const [result, setResult] = useState<ScanResponse | null>(null)
  const controller = useRef<AbortController | null>(null)
  const active = action !== null
  const [retry, setRetry] = useState<RetryStatus | null>(null)
  const [error, setError] = useState('')
  const [stopped, setStopped] = useState(false)
  const help = useRef<HTMLDialogElement>(null)

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    void run('next', null)
  }

  async function run(mode: Action, current: ScanResponse | null) {
    if (controller.current) return
    const request = new AbortController()
    controller.current = request
    setStopped(false)
    setAction(mode)
    if (!current) setResult(null)
    setError('')
    try {
      const page = current ?? await extractPage(targetUrl.trim(), scope, request.signal, setRetry)
      request.signal.throwIfAborted()
      await checkLinks(page, mode, request.signal, (data, status) => {
        setResult(data)
        setProgress(status)
      })
    } catch (err) {
      if (request.signal.aborted) setStopped(true)
      else setError(err instanceof Error ? err.message : 'ページを取得できませんでした。')
    } finally {
      controller.current = null
      setAction(null)
    }
  }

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
            <input aria-label="ページURL" disabled={active} type="url" required placeholder="https://example.com" autoComplete="url"
              value={targetUrl} onChange={event => setTargetUrl(event.target.value)} />
            {active ? <button type="button" key="stop" className="stop" onClick={() => controller.current?.abort()}>停止</button> :
              <button type="submit" key="start">スキャン <span aria-hidden="true">→</span></button>}
          </form>
          <div className="scope" role="group" aria-label="検査対象">
            <span>検査対象</span>
            {(Object.keys(scopes) as Scope[]).map(value =>
              <button key={value} disabled={active} aria-pressed={scope === value}
                onClick={() => setScope(value)}>{scopes[value]}</button>)}
          </div>
          {error ? <p className="error-text" role="alert">{error}</p> :
            retry ? <div className="hint retry-notice" role="status">
              <strong>ブラウザの起動制限のため待機中です。</strong>
              <span>{retry.seconds}秒後に自動で再試行します（{retry.attempt}/{MAX_SCAN_RETRIES}回目）</span>
            </div> : <div className="hint" role="status">
              {active && !result ? 'ページを読み込み、リンクを探しています…' :
                stopped && !result ? '読み込みを停止しました。' : `初回${PAGE_SIZE}件・追加検査で最大${max}件`}
            </div>}
        </section>
        {result && <Results result={result} action={action} progress={progress}
          interrupted={stopped || !!error} run={mode => run(mode, result)} />}
      </main>
      <dialog ref={help} aria-labelledby="guide">
        <h2 id="guide">LinkScopeの使い方</h2>
        <p>公開ページのURLを入力して「スキャン」を押します。内部は読み込み後のページと同じオリジン（プロトコル・ホスト・ポート）、外部はそれ以外です。</p>
        <p>先頭{PAGE_SIZE}件を4件ずつ検査します。続きは同じページを再取得せずに最大{max}件まで検査できます。対象を変更したらもう一度スキャンしてください。</p>
        <p>404・410は「リンク切れ」、500番台は「サーバーエラー」です。アクセス制限やタイムアウトの場合は、リンク先を開いて確認してください。</p>
        <p>クリックが必要なボタンやログイン後のページは対象外です。判定を押すと一覧とCSVを絞り込めます。要確認は正常・転送以外の結果です。再検査は絞り込みに関係なく要確認の全件が対象です。</p>
        <button className="secondary" onClick={() => help.current?.close()}>閉じる</button>
      </dialog>
    </>
  )
}
