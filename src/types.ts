export type LinkState = 'alive' | 'redirect' | 'forbidden' | 'dead' | 'error'
export type ScanMode = 'html' | 'browser'

export interface ScannedLink {
  url: string
  text: string
  type: 'internal' | 'external'
  initialStatus: number | null
  finalStatus: number | null
  state: LinkState
  redirectTo: string | null
  responseTimeMs: number | null
  error: string | null
}

export interface ScanResponse {
  sourceUrl: string
  scannedAt: string
  mode: ScanMode
  total: number
  truncated: boolean
  links: ScannedLink[]
}
