import { usePlatformHttp } from '~/composables/usePlatformHttp'

export type MiniappRole = 'teacher' | 'parent'

export interface AppRegistration {
  app_id: string
  name: string
}

export interface AppDetails extends AppRegistration {
  verified: boolean
  verified_at: string | null
  suspended: boolean
  review_ref: string
  release_version: string
  brand_version: string
  build_sha256: string
  rollback_version: string
}

export interface PairDetails {
  revision: number
  business_open: boolean
  teacher: AppDetails | null
  parent: AppDetails | null
}

type Registration = Record<MiniappRole, AppRegistration> & { revision: 0; reason: string }

export type PairOperation =
  | { action: 'open' | 'close' }
  | { action: 'verify' | 'suspend' | 'resume' | 'release' | 'rollback'; role: MiniappRole }

type Action = PairOperation & { revision: number; reason: string; release_version?: string }

const path = (id: number) => `/platform/kindergartens/${id}/miniapps`

export function getPair(id: number) {
  return usePlatformHttp().get<PairDetails>(path(id))
}

export function registerPair(id: number, body: Registration) {
  return usePlatformHttp().put<PairDetails>(path(id), body, { noPlatformAuthReplay: true })
}

export function applyPairAction(id: number, body: Action) {
  return usePlatformHttp().post<PairDetails>(path(id) + '/actions', body, { noPlatformAuthReplay: true })
}
