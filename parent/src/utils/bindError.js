// 绑定孩子的失败分档。
//
// 后端三条失败语义（server/internal/handler/http/parent_portal.go#ParentBindStudent）：
//   404 / 40400 学号无效       → 让用户改码重填才有意义
//   409 / 40900 已绑定过该孩子 → 清空输入并不能解决问题，不给「重新填写」
//   422 / 42200 学号格式错误   → 输入本身不合法，不给「重新填写」
//   其他         绑定学生失败   → 保留输入，可直接重试

const NOT_FOUND = "学号无效，请向老师确认孩子的学号后重新输入。"
const ALREADY_BOUND = "已绑定过该孩子"
const INVALID = "学号格式不正确"
const INTERNAL = "绑定学生失败"

function errorCode(err) {
  return Number(err?.code)
}

export function toBindError(err) {
  const code = errorCode(err)
  const isNotFound = code === 40400 || code === 404
  const isAlreadyBound = code === 40900 || code === 409
  const isInvalid = code === 42200 || code === 422
  const fallback = isNotFound
    ? NOT_FOUND
    : isAlreadyBound
      ? ALREADY_BOUND
      : isInvalid
        ? INVALID
        : INTERNAL
  const message = String(err?.message || "").trim() || fallback

  return {
    // server 表示请求已到后端且被明确拒绝；客户端校验不经过这里。
    kind: "server",
    message,
    // 只有「查无此学号」值得让用户清空重填；已绑定/格式错/服务异常清空无用。
    refill: isNotFound
  }
}
