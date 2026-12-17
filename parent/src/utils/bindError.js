// 绑定孩子的失败分档。页面只消费稳定文案与动作，不暴露服务端内部信息。
function errorCode(err) {
  const code = Number(err?.code ?? err?.statusCode)
  return Number.isFinite(code) ? code : 0
}

export function toBindError(err) {
  const code = errorCode(err)
  if (code === 40400 || code === 404) {
    return {
      kind: "notfound",
      title: "没有找到这个学号",
      body: "学号无效，请向老师确认孩子的学号后重新输入。",
      action: "重新输入",
      refill: true,
      switchChild: false
    }
  }

  if (code === 40902) {
    return {
      kind: "ambiguous",
      title: "这个学号对应多个孩子",
      body: "请联系园所核对学号后重新输入。",
      action: "重新输入",
      refill: true,
      switchChild: false
    }
  }

  if (code === 40900 || code === 409) {
    return {
      kind: "bound",
      title: "你已经绑定过这个孩子",
      body: "这个孩子已经在你的账号下。可以在「我的」里切换孩子，或向老师索取另一个孩子的学号。",
      action: "换个学号",
      refill: true,
      switchChild: true
    }
  }

  if (code === 42200 || code === 422) {
    return {
      kind: "invalid",
      title: "学号无效",
      body: "请向班级老师确认孩子的学号，或重新输入。",
      action: "重新输入",
      refill: true,
      switchChild: false
    }
  }

  if (code === 403 || code === 40302 || code === 40300) {
    return {
      kind: "phone-required",
      title: "绑定手机号以查看孩子信息",
      body: "园所已为你创建家长账号。授权微信手机号后，系统会自动匹配孩子的在园信息。",
      action: "去首页绑定手机号",
      refill: false,
      switchChild: false
    }
  }

  if (!code && /网络|network|timeout|request:fail/i.test(String(err?.message || err?.errMsg || ""))) {
    return {
      kind: "network",
      title: "网络不稳定",
      body: "网络不稳定，请重试。",
      action: "重试",
      refill: false,
      switchChild: false
    }
  }

  return {
    kind: "invalid",
    title: "学号无效",
    body: "请向班级老师确认孩子的学号，或重新输入。",
    action: "重新输入",
    refill: true,
    switchChild: false
  }
}
