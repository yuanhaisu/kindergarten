export type ReviewMethod = 'in_person' | 'records_checked'

export function confirmContact(
  role: 'teacher' | 'parent',
  userId: number,
  body: { phone: string; auth_version: number; reason: ReviewMethod },
) {
  const roster = role === 'teacher' ? 'teachers' : 'parents'
  return useHttp().post(`/admin/${roster}/${userId}/contact/confirm`, body, { noAdminAuthReplay: true })
}
