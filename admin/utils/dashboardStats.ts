import type { DashboardOverview } from '../types/api'

export function dashboardStats(rt?: Partial<DashboardOverview['realtime']>) {
  return {
    totalStudents: rt?.total_student_count ?? '暂无统计',
    todayAttendance: rt?.present_count ?? '暂无统计',
    attendanceRate: rt?.total_student_count && rt.present_count != null
      ? rt.attendance_rate || undefined
      : undefined,
  }
}
