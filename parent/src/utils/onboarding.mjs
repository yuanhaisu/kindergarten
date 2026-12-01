// 首登分流：手机号绑定成功后，按孩子列表决定去绑孩子还是回首页。
// 独立成纯函数，便于在 node --test 里覆盖首登分流的两个分支。

export function hasParentRole(user) {
  return Array.isArray(user?.roles) && user.roles.some((role) => role && role.role === "parent")
}

export function routeAfterPhoneBind(students) {
  return Array.isArray(students) && students.length === 0 ? "bind-child" : "home"
}
