import test from 'node:test'
import assert from 'node:assert/strict'
import babel from '@babel/core'
import scoping from '@babel/plugin-transform-block-scoping'
import { checkAsyncScope } from '../../scripts/check-wechat-async.mjs'

test('二次转译前拒绝会覆盖身份模块和页面引用的异步块级声明', async () => {
  const before = `
    const auth = { getToken: () => 7 }
    async function load() {
      const key = auth.getToken()
      try {
        const auth = await Promise.resolve(2)
        return [key, auth]
      } finally {}
    }
  `
  assert.throws(() => checkAsyncScope(babel, before, 'task.js'), /块级声明.*task.js/)
  const { code } = babel.transformSync(before, {
    babelrc: false, configFile: false, plugins: [scoping]
  })
  checkAsyncScope(babel, code, 'task.js')
  assert.deepEqual(await new Function(code + ';return load()')(), [7, 2])
})

test('循环和异常块同样要检查，保留普通同步函数的词法作用域', () => {
  const loop = 'for (const row of rows) { await read(row) }'
  const caught = 'try { await read() } catch (err) { let code = err.code; return code }'
  for (const body of [loop, caught]) {
    assert.throws(() => checkAsyncScope(babel, `const fn = async () => { ${body} }`, 'page.js'), /块级声明/)
  }
  checkAsyncScope(babel, 'async function load() { const x = () => { if (true) { const y = 1 } }; await x() }', 'page.js')
})
