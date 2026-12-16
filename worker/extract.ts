import type { Page } from '@cloudflare/playwright'
import { MAX_LINKS, type Extraction, type Link, type Scope } from '../src/types'
import { publicUrl } from './links'

// Runs in the rendered document. Never click buttons or evaluate handler code.
export function readDocument({ limit, origin, scope }: { limit: number, origin: string, scope: Scope }) {
  const links = new Map<string, string>()
  const missing = new Set<string>()
  const roots: (Document | ShadowRoot)[] = [document]
  let buttonCount = 0
  const assignment = /^(?:window\.|document\.)?location(?:\.href)?\s*=\s*(['"])([^'"\\]+)\1$/
  const navigation = /^(?:(?:window\.)?location\.(?:assign|replace)|router\.(?:push|replace))\s*\(\s*(['"])([^'"\\]+)\1\s*\)$/
  const popup = /^(?:window\.)?open\s*\(\s*(['"])([^'"\\]+)\1\s*(?:,\s*['"][^'"]*['"]\s*){0,2}\)$/
  const currentPage = location.href.split('#')[0]
  for (const root of roots) {
    for (const el of Array.from(root.querySelectorAll('*'))) {
      if (el.shadowRoot) roots.push(el.shadowRoot)
      if (el.localName === 'button') buttonCount++
      if (!el.matches('a[href],area[href],button,[role="button"],[role="link"],input[type="button"],[onclick]')) continue
      let raw = el.matches('a,area') ? el.getAttribute('href') : null
      if (!raw) {
        const handler = el.getAttribute('onclick')?.trim().replace(/^return\s+/, '').replace(/;(\s*return false;?)?$/, '')
        raw = handler?.match(assignment)?.[2] || handler?.match(navigation)?.[2] || handler?.match(popup)?.[2]
          || el.getAttribute('data-href') || el.getAttribute('data-url')
      }
      if (!raw?.trim()) continue
      let target: URL
      try {
        target = new URL(raw, document.baseURI)
      } catch {
        continue
      }
      if (!['https:', 'http:'].includes(target.protocol)) continue
      if (target.port || target.username || target.password) continue
      const type = target.origin === origin ? 'internal' : 'external'
      if (scope !== 'all' && type !== scope) continue
      const hash = target.hash.slice(1)
      target.hash = ''
      if (hash && target.href === currentPage && !/^(?:top$|[!/]|:~:)/i.test(hash)) {
        let id = hash.split(':~:')[0]
        try { id = decodeURIComponent(id) } catch { /* Keep literal percent signs. */ }
        if (!document.getElementById(id) && !document.getElementsByName(id).length && missing.size < limit) {
          missing.add(target.href + '#' + hash)
        }
      }
      if (links.size <= limit && !links.has(target.href)) {
        const label = el.textContent?.trim() || el.getAttribute('aria-label') || el.querySelector('img')?.alt || ''
        links.set(target.href, label.slice(0, 200))
      }
    }
  }
  return { entries: [...links], missing: [...missing], buttonCount }
}

export async function collectLinks(page: Page, scope: Scope = 'all'): Promise<Extraction> {
  // Give hydration and lazy content a bounded window, even on infinite feeds.
  await page.evaluate(async () => {
    const start = Date.now()
    let lastChange = start
    const observer = new MutationObserver(() => { lastChange = Date.now() })
    observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'src'] })
    const y = scrollY
    for (let step = 1; step <= 5; step++) {
      scrollTo({ top: document.documentElement.scrollHeight * step / 5, behavior: 'instant' })
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    scrollTo({ top: y, behavior: 'instant' })
    while (Date.now() - start < 4500) {
      const hasLinks = document.querySelector('a[href],area[href]')
      if (hasLinks && Date.now() - start >= 2200 && Date.now() - lastChange >= 650) break
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    observer.disconnect()
  })
  const source = publicUrl(page.url())
  const links = new Map<string, Link>()
  const missing = new Set<string>()
  const frames = page.frames()
  // Apply the scope before limiting each frame so internal links cannot crowd out external ones.
  const options = { limit: MAX_LINKS, origin: source.origin, scope }
  const documents = await Promise.allSettled(frames.map(frame => frame.evaluate(readDocument, options)))
  let skippedFrames = 0
  let buttonCount = 0
  for (const [index, result] of documents.entries()) {
    if (result.status === 'rejected') {
      if (frames[index] === page.mainFrame()) throw result.reason
      skippedFrames++
      continue
    }
    buttonCount += result.value.buttonCount
    for (const hash of result.value.missing) {
      if (missing.size < MAX_LINKS) missing.add(hash)
    }
    for (const [href, text] of result.value.entries) {
      if (links.size > MAX_LINKS) break
      try {
        const url = publicUrl(href)
        if (links.has(url.href)) continue
        links.set(url.href, {
          url: url.href, text, type: url.origin === source.origin ? 'internal' : 'external',
        })
      } catch {
        // Skip unsupported destinations.
      }
    }
  }
  return {
    links: [...links.values()].slice(0, MAX_LINKS),
    truncated: links.size > MAX_LINKS,
    missingAnchors: [...missing],
    skippedFrames,
    buttonCount,
  }
}
