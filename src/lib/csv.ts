import type { ScanResponse } from '../types'

const escapeCsv = (value: unknown) => {
  const text = String(value ?? '')
  return `"${text.replaceAll('"', '""')}"`
}

export function downloadCsv(result: ScanResponse) {
  const rows = [
    [
      'URL',
      'Link Text',
      'Type',
      'Initial Status',
      'Final Status',
      'Result',
      'Redirect To',
      'Response Time (ms)',
      'Error',
    ],
    ...result.links.map((link) => [
      link.url,
      link.text,
      link.type,
      link.initialStatus,
      link.finalStatus,
      link.state,
      link.redirectTo,
      link.responseTimeMs,
      link.error,
    ]),
  ]

  const csv = '\uFEFF' + rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')

  anchor.href = objectUrl
  anchor.download = `link-scope-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(objectUrl)
}
