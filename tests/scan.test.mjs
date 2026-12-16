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
