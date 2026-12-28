import { requestWithAuth } from "@/api/http"

// 孩子信息页专用的三个接口（profile / students / unbind）走静默：
// 页面自带错误态与 toast，避免 http 层再叠一次全局提示。
export function fetchStudentProfile(studentId) {
  return requestWithAuth({
    url: "/parent/student/profile",
    method: "GET",
    data: { student_id: studentId },
    silent: true
  })
}

export function updateStudentProfile(studentId, data) {
  return requestWithAuth({
    url: "/parent/student/profile",
    method: "PUT",
    data: { ...data, student_id: studentId },
    // 页面在编辑层内保留错误与重试，避免 http 层再叠一次全局提示。
    silent: true
  })
}

export function fetchStudents(options = {}) {
  return requestWithAuth({
    url: "/parent/students",
    method: "GET",
    reselect: options.reselect === true,
    silent: true,
    deferConsentRedirect: Boolean(options.deferConsentRedirect)
  })
}

export function bindStudent(studentNo) {
  return requestWithAuth({
    url: "/parent/students/bind",
    method: "POST",
    data: { student_no: studentNo },
    // 绑定页在输入区原位播报三种失败文案；让 http 层再弹一次全局 toast
    // 会盖掉更准确的分档提示（与 fetchStudents 同一约定）。
    silent: true
  })
}

export function unbindStudent(studentId) {
  return requestWithAuth({
    url: `/parent/students/${studentId}`,
    method: "DELETE",
    silent: true
  })
}
