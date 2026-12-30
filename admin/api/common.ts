import type { AuthUser, UploadedFile } from '~/types/api'

/** 当前用户资料（三端通用） */
export function getUserProfile() {
  return useHttp().get<AuthUser & { created_at?: string }>('/common/user/profile')
}

/**
 * 统一上传通道（多端共用）。
 * 返回的 `id` 即业务的 file_id 引用（如人脸底库提交 /admin/students/:id/faces 的 file_ids）。
 */
export function uploadFile(file: File, bizType: string) {
  const fd = new FormData()
  fd.append('file', file)
  fd.append('biz_type', bizType)
  // 覆盖默认 JSON 类型，避免 Axios 把文件转为空对象。浏览器补齐 multipart 边界。
  return useHttp()
    .raw.post<UploadedFile>('/common/upload', fd, {
      // 文件可能已登记，返回临时链接时才发现登录过期。不能据一次 401 再次上传。
      noAdminAuthReplay: true,
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    .then((r) => r.data as UploadedFile)
}
