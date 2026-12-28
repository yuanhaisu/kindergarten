import type { PageParams, PageResult, TeacherDetail, TeacherInvitation, TeacherItem } from '~/types/api'
import type { MemberSupportView } from './parents'

export function getTeacherSupport(id: number) {
  return useHttp().get<MemberSupportView>(`/admin/teachers/${id}/support`)
}

export function unbindTeacherIdentity(id: number, identityId: number) {
  return useHttp().delete(`/admin/teachers/${id}/identities/${identityId}`, { noAdminAuthReplay: true })
}

export function getTeachers(params?: PageParams & { class_id?: number; status?: number; keyword?: string }) {
  return useHttp().get<PageResult<TeacherItem>>('/admin/teachers', { params })
}

export function getTeacher(id: number) {
  return useHttp().get<TeacherDetail>(`/admin/teachers/${id}`)
}

export function createTeacher(body: Record<string, unknown>) {
  return useHttp().post<{ id: number; invite_code: string; expires_at: string; created_at: string }>('/admin/teachers', body)
}

export function updateTeacher(id: number, body: Record<string, unknown>) {
  const http = useHttp()
  const path = `/admin/teachers/${id}`
  type Result = { id: number; updated_at: string }
  return 'phone' in body
    ? http.put<Result>(path, body, { noAdminAuthReplay: true })
    : http.put<Result>(path, body)
}

export function deleteTeacher(id: number) {
  return useHttp().delete(`/admin/teachers/${id}`)
}

export function updateTeacherStatus(id: number, body: { status: number; reason?: string }) {
  return useHttp().put<{ id: number; status: number; status_label: string; updated_at: string }>(
    `/admin/teachers/${id}/status`,
    body,
    { noAdminAuthReplay: true },
  )
}

export function getTeacherInvitation(id: number) {
  return useHttp().get<TeacherInvitation | { invitation: null }>(`/admin/teachers/${id}/invitation`)
}

export function regenerateTeacherInvitation(id: number) {
  return useHttp().post<TeacherInvitation>(`/admin/teachers/${id}/invitation`, undefined, { noAdminAuthReplay: true })
}

export function getTeacherInviteCode(id: number) {
  // 二维码接口可能签发新邀请，不自动重放。
  return useHttp().getBlob(`/admin/teachers/${id}/invitation/qrcode`, { noAdminAuthReplay: true })
}
