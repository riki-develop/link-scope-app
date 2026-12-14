export const MAX_LINKS = 150
export const BATCH_SIZE = 4

export type LinkState = 'alive' | 'redirect' | 'forbidden' | 'dead' | 'server' | 'timeout' | 'error'

export interface Link {
  url: string
  text: string
  type: 'internal' | 'external'
}

export interface CheckResult {
  url: string
  state: LinkState
  initialStatus: number | null
  finalStatus: number | null
  redirectTo: string | null
  responseTimeMs: number | null
  error: string | null
}

export interface Extraction {
  buttonCount: number
  missingAnchors: string[]
  skippedFrames: number
  truncated: boolean
  links: Link[]
}

export interface ScanResponse extends Extraction {
  total: number
  links: (Link & CheckResult)[]
}
