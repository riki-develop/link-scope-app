import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => vite.close())
const { extractPage, checkLinks, needsReview } = await vite.ssrLoadModule('/src/lib/scan.ts')
const { readDocument, collectLinks } = await vite.ssrLoadModule('/worker/extract.ts')
const { browserLimitResponse } = await vite.ssrLoadModule('/worker/browserLimit.ts')
const source = 'https://example.com/'
const links = Array.from({ length: 385 }, (_, n) => ({ url: source + n, type: 'internal', text: String(n) }))
const signal = new AbortController().signal

test('150件ずつ追加し、残りをまとめて検査してもURLを重複して検査しない', async t => {
  const batches = []
  const fetch = t.mock.method(globalThis, 'fetch', (path, { body }) => {
    const { urls } = JSON.parse(body)
    if (path === '/api/scan') return Response.json({ links })
    batches.push(urls)
    return Response.json(urls.map(url => ({ url, state: 'alive' })))
  })
  let result = await extractPage(source, 'internal', signal)
  const update = next => { result = next }
  for (const [mode, total] of [['next', 150], ['next', 300], ['all', 385]]) {
    await checkLinks(result, mode, signal, update)
    assert.equal(result.checked.length, total)
  }
  assert.equal(fetch.mock.calls.length, batches.length + 1)
  assert.equal(JSON.parse(fetch.mock.calls[0].arguments[1].body).scope, 'internal')
  assert.ok(batches.every(batch => batch.length <= 4))
  assert.deepEqual(batches.flat(), links.map(link => link.url))
})

test('要確認のみ再検査し、停止した場合も完了分と残りの元の結果を保持する', async t => {
  const states = ['alive', 'dead', 'server', 'timeout', 'redirect', 'forbidden', 'error']
  const checked = states.map((state, i) => ({ ...links[i], state }))
  let result = { checked, links }
  const calls = []
  t.mock.method(globalThis, 'fetch', (_, { body }) => {
    const { urls } = JSON.parse(body)
    calls.push(...urls)
    return Response.json(urls.map(url => ({ url, state: 'alive' })))
  })
  const controller = new AbortController()
  await assert.rejects(checkLinks(result, 'retry', controller.signal, (next, progress) => {
    result = next
    if (progress.done === 4) controller.abort()
  }), { name: 'AbortError' })
  assert.deepEqual(result.checked.filter(needsReview), [checked[6]])
  await checkLinks(result, 'retry', signal, next => { result = next })
  assert.deepEqual(calls, [1, 2, 3, 5, 6].map(i => links[i].url))
  assert.deepEqual(result.checked.map(row => row.url), checked.map(row => row.url))
  assert.equal(result.checked.filter(needsReview).length, 0)
})

test('通信エラーは判定不能として残し、停止後は未検査分から再開する', async t => {
  const controller = new AbortController()
  let result = { links: links.slice(0, 9), checked: [] }
  const fetch = t.mock.method(globalThis, 'fetch', () => Response.json({}, { status: 503 }))
  await assert.rejects(checkLinks(result, 'all', controller.signal, (next, progress) => {
    result = next
    if (progress.done === 4) controller.abort()
  }), { name: 'AbortError' })
  assert.equal(result.checked.length, 4)
  await checkLinks(result, 'next', signal, next => { result = next })
  assert.equal(result.checked.length, 9)
  assert.ok(result.checked.every(row => row.state === 'error'))
  assert.equal(JSON.parse(fetch.mock.calls[1].arguments[1].body).urls[0], links[4].url)
})

test('内部・外部を絞ってから重複を除き、1000件の境界で警告を切り替える', async t => {
  const urls = Array.from({ length: 1000 }, (_, i) => source + i)
  urls.push(source + '0#anchor', 'https://example.org/one')
  const frame = { evaluate: (fn, options) => fn(options) }
  const page = { evaluate() {}, url: () => source, frames: () => [frame] }
  globalThis.location = { href: source }
  globalThis.document = {
    baseURI: source,
    querySelectorAll: () => urls.map(url => ({
      matches: () => true, getAttribute: () => url, textContent: url,
    })),
  }
  t.after(() => { delete globalThis.location; delete globalThis.document })
  assert.equal(readDocument({ limit: 1, origin: new URL(source).origin, scope: 'external' }).entries.length, 1)
  const internal = await collectLinks(page, 'internal')
  assert.equal(internal.links.length, 1000)
  assert.equal(internal.truncated, false)
  const all = await collectLinks(page)
  assert.equal(all.links.length, 1000)
  assert.equal(all.truncated, true)
  assert.equal((await collectLinks(page, 'external')).links[0].url, 'https://example.org/one')
})

const launchError = message => new Error('Unable to create new browser: code: 429: message: ' + message)
const limited = () => browserLimitResponse(launchError('Rate limit exceeded'))

test('ブラウザ起動時の429だけを判別し、日次上限では待機しない', async t => {
  assert.equal(browserLimitResponse(new Error('HTTP 429')), null)
  assert.equal(browserLimitResponse(new Error('Unable to create new browser: code: 500')), null)
  assert.equal(limited().status, 429)
  assert.equal(limited().headers.get('Retry-After'), '21')
  const fetch = t.mock.method(globalThis, 'fetch', () =>
    browserLimitResponse(launchError('Browser time limit exceeded for today')))
  await assert.rejects(extractPage(source, 'all', signal), /午前9時/)
  assert.equal(fetch.mock.calls.length, 1)
})

test('残り秒数を更新し、待機後に同じ条件でスキャンを再試行する', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const fetch = t.mock.method(globalThis, 'fetch', () => Response.json({ links }))
  fetch.mock.mockImplementationOnce(limited)
  const started = Promise.withResolvers()
  const ticks = []
  const result = extractPage(source, 'external', signal, status => {
    ticks.push(status)
    started.resolve()
  })
  await started.promise
  assert.deepEqual(ticks[0], { seconds: 21, attempt: 1 })
  for (let i = 0; i < 20; i++) t.mock.timers.tick(1000)
  assert.equal(ticks.at(-1).seconds, 1)
  assert.equal(fetch.mock.calls.length, 1)
  t.mock.timers.tick(1000)
  assert.equal((await result).links.length, 385)
  assert.equal(ticks.at(-1), null)
  assert.equal(fetch.mock.calls.length, 2)
  assert.equal(fetch.mock.calls[0].arguments[1].body, fetch.mock.calls[1].arguments[1].body)
})

test('待機中の停止でカウントダウンを消し、再送しない', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const fetch = t.mock.method(globalThis, 'fetch', limited)
  const controller = new AbortController()
  const ticks = []
  await assert.rejects(extractPage(source, 'all', controller.signal, status => {
    ticks.push(status)
    if (status) controller.abort()
  }), { name: 'AbortError' })
  t.mock.timers.tick(60000)
  assert.deepEqual(ticks, [{ seconds: 21, attempt: 1 }, null])
  assert.equal(fetch.mock.calls.length, 1)
})

test('制限が続いても再試行を2回で打ち切る', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const fetch = t.mock.method(globalThis, 'fetch', limited)
  const attempts = []
  await assert.rejects(extractPage(source, 'all', signal, status => {
    if (status) {
      attempts.push(status.attempt)
      t.mock.timers.tick(21000)
    }
  }), /自動再試行を終了/)
  assert.deepEqual(attempts, [1, 2])
  assert.equal(fetch.mock.calls.length, 3)
})
