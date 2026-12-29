import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root, roles } from './config.mjs'
import { protectPage } from './page-guard.mjs'

for (const role of roles) {
  test(role + ' 专属业务页统一处理身份失效，包括非栈顶页面。登录、同意和协议页仍可访问', () => {
    const src = join(root, role, 'src')
    const config = JSON.parse(readFileSync(join(src, 'pages.json'), 'utf8'))
    for (const { path } of config.pages) {
      if (['pages/kindergartens/index', 'pages/auth/bind'].includes(path)) continue
      const name = role === 'parent' && path === 'pages/profile/index' ? 'pages/profile/dedicated' : path
      const raw = readFileSync(join(src, name + '.vue'), 'utf8')
      const output = protectPage(raw, path, role)
      if (['pages/auth/login', 'pages/auth/consent', 'pages/auth/policy'].includes(path)) {
        assert.equal(output, raw)
      } else {
        assert.match(output, /v-if="dmpPageActive"/, path)
        assert.match(output, /当前身份已失效，请重新登录/, path)
        assert.match(output, /onUnloadDmp\(dmpPage\.stop\)/, path)
        assert.throws(() => protectPage(output, path, role))
      }
    }
  })
}

test('出现不支持的页面结构或新认证入口时禁止静默遗漏', () => {
  assert.throws(() => protectPage('<template>old</template>', 'pages/notice/index', 'teacher'))
  assert.throws(() => protectPage('<script setup></script><template>new</template>', 'pages/auth/new', 'parent'))
})
