import { describe, expect, it } from 'vitest'
import { dashboardStats } from '../../utils/dashboardStats'

describe('园长看板', () => {
  it('保留真实零出勤和当天比率', () => {
    expect(dashboardStats({ total_student_count: 1, present_count: 0, attendance_rate: '0.0%' }))
      .toEqual({ totalStudents: 1, todayAttendance: 0, attendanceRate: '0.0%' })
  })
  it('没有分母时不展示比率，也不用到园和请假人数推算总人数', () => {
    expect(dashboardStats({ present_count: 3, leave_count: 1, attendance_rate: '0%' }))
      .toEqual({ totalStudents: '暂无统计', todayAttendance: 3, attendanceRate: undefined })
    expect(dashboardStats({ total_student_count: 0, present_count: 0, attendance_rate: '0%' }))
      .toEqual({ totalStudents: 0, todayAttendance: 0, attendanceRate: undefined })
    expect(dashboardStats().todayAttendance).toBe('暂无统计')
  })
})
