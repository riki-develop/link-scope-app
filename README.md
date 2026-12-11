# LinkScope

A Web QA tool that scans links on public webpages and checks their HTTP status.

## Scan modes

### HTML

Fetches the server-returned HTML and extracts `<a href>` links with Cheerio. This is the fast/default mode.

### Browser

Launches Chromium with Playwright, executes JavaScript, waits briefly for the rendered page to settle, and extracts links from the resulting DOM.

Browser mode preserves URL fragments (`#section`) so its unique-link count is closer to this browser-console check:

```js
new Set([...document.querySelectorAll('a[href]')].map((a) => a.href)).size
```

## Stack

- React
- Vite
- TypeScript
- SCSS
- Netlify Functions
- Cheerio
- Playwright Core
- `@sparticuz/chromium` for Netlify
- pnpm

## Install

This package intentionally does not include a lockfile because Browser mode adds new dependencies to the uploaded project.

Run:

```bash
pnpm install
```

For reliable local Browser-mode testing, also install the Chromium version matched to Playwright:

```bash
pnpm browser:install
```

Commit the newly generated `pnpm-lock.yaml` before deploying to Netlify.

## Local development

```bash
pnpm dev
```

Open:

```text
http://localhost:8888
```

Browser mode looks for Chromium in this order:

1. `CHROME_EXECUTABLE_PATH`
2. Playwright's installed Chromium (recommended)
3. installed Google Chrome / Chromium / Edge

If Browser mode says Chromium is missing:

```bash
pnpm browser:install
```

## Build

```bash
pnpm build
```

## Netlify

The HTML and Browser modes use separate functions:

```text
/api/scan          -> scan.ts
/api/scan-browser  -> scan-browser.ts
```

The browser function uses `playwright-core@1.57.0` and `@sparticuz/chromium@143.0.4`. They are deliberately pinned to Chromium 143-era versions for compatibility and Node 20 support.

`netlify.toml` keeps Playwright/Chromium external for the browser function and explicitly includes the Chromium binary files that are loaded at runtime.

## Browser-mode behavior

- JavaScript executes before links are extracted.
- The function waits 1.5 seconds after `DOMContentLoaded` before reading anchors.
- URL fragments are preserved in Browser mode.
- HTML mode continues to remove URL fragments.
- Up to 150 unique links are health-checked.
- Link health checking remains HEAD-first with GET fallback.

## Security

Browser mode retains the existing public-network restrictions and also intercepts browser requests. Requests whose hostname resolves to private/non-public addresses are blocked.

This is still an MVP security baseline. A public high-traffic deployment should add rate limiting, quotas, abuse monitoring, and stronger DNS-rebinding protections.

## Important serverless note

Chromium is significantly heavier than the HTML scanner. Browser mode can have a noticeably slower cold start and may approach serverless execution limits on complex pages. If Netlify reports a function-size issue, migrate the Browser function to `@sparticuz/chromium-min` plus an externally hosted Chromium pack.
