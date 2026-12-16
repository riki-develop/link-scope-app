export const MAX_LINKS = 1000
export const PAGE_SIZE = 150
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

export type Scope = 'all' | Link['type']
export type CheckedLink = Link & CheckResult

export interface ScanResponse extends Extraction {
  scope: Scope
  source: string
  checked: CheckedLink[]
}
