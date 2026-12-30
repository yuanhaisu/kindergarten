// 模拟另一页签先占用本端登录队列。表单已拿到正常响应，浏览器仍未授予锁。
export function holdSessionQueue(domain: 'admin' | 'platform') {
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  const original = Object.getOwnPropertyDescriptor(navigator, 'locks')
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      async request(name: string, action: () => Promise<void>) {
        if (name === `kindergarten:${domain}:renewal`) await waiting
        return action()
      },
    },
  })
  return {
    release,
    restore() {
      release()
      if (original) Object.defineProperty(navigator, 'locks', original)
      else Reflect.deleteProperty(navigator, 'locks')
    },
  }
}
