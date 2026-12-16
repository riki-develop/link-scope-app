// Playwright exposes the launch status and body in the error, but drops Retry-After.
// Allow one second beyond the Free plan's 20-second browser creation interval.
const RETRY_SECONDS = 21

export function browserLimitResponse(error: unknown): Response | null {
  if (!(error instanceof Error) || !/Unable to create new browser: code: 429\b/i.test(error.message)) {
    return null
  }
  if (/browser time limit exceeded for today/i.test(error.message)) {
    return Response.json({
      code: 'BROWSER_DAILY_LIMIT',
      error: '本日のブラウザ利用上限に達しました。次の午前9時（日本時間）に利用枠がリセットされます。',
    }, { status: 429 })
  }
  return Response.json({
    code: 'BROWSER_RATE_LIMIT',
    error: 'ブラウザの起動が一時的に制限されています。',
  }, { status: 429, headers: { 'Retry-After': String(RETRY_SECONDS) } })
}
