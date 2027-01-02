import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

function load(app, file, bindings, names) {
  const code = readFileSync(new URL("../../" + app + "/src/" + file + ".js", import.meta.url), "utf8")
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^export /gm, "")
  return new Function(...Object.keys(bindings), code + "\nreturn {" + names + "}")(...Object.values(bindings))
}

function setup(app) {
  const store = new Map()
  const calls = []
  const uni = {
    getStorageSync: key => store.get(key),
    setStorageSync: (key, value) => store.set(key, value),
    removeStorageSync: key => store.delete(key),
    request: req => calls.push(req),
    uploadFile: req => { calls.push(req) }
  }
  const auth = load(app, "utils/auth", { uni, parentSession: null, teacherSession: null, clearCurrentStudentId() {}, clearEntitlementCache() {} },
    "clearAuth,clearScopedCaches,getToken,getRefreshToken,setToken,setRefreshToken,setUser,getSessionVersion")
  auth.setToken("initial")
  auth.setRefreshToken("first")
  const http = load(app, "api/http", { uni, ...auth, config: {baseURL:""} }, "requestWithAuth,uploadFile,switchKindergartenSession")
  return {auth,http,calls}
}

for (const app of ["parent","teacher"]) {
  test(app + " 返回原园也不接收上一次的读取结果", async () => {
    const {http,calls} = setup(app)
    const old = assert.rejects(http.requestWithAuth({url:"/mock"}),{code:"SESSION_CHANGED"})
    for (const garden of [2,1]) {
      const switching = http.switchKindergartenSession(garden)
      await Promise.resolve()
      calls.at(-1).success({statusCode:200,data:{code:0,data:{token:"next"+garden,refresh_token:"renew"+garden}}})
      await switching
    }
    calls[0].success({statusCode:200,data:{code:0,data:{}}})
    await old
    assert.equal(calls.length,3)
  })

  test(app + " 等待切园的 401 不补发旧请求", async () => {
    const {http,calls} = setup(app)
    const old = assert.rejects(http.requestWithAuth({url:"/mock"}),{code:"SESSION_CHANGED"})
    const switching = http.switchKindergartenSession(2)
    await Promise.resolve()
    calls[0].success({statusCode:401,data:{code:40100}})
    calls[1].success({statusCode:200,data:{code:0,data:{token:"next",refresh_token:"renew"}}})
    await switching
    await old
    assert.equal(calls.length,2)
  })
  for (const statusCode of [200,401]) {
    test(app + " 丢弃切园前的提交和上传响应 " + statusCode, async () => {
      const {http,calls,auth} = setup(app)
      const pending = Promise.allSettled([
        http.requestWithAuth({url:"/mock",method:"POST"}),
        http.uploadFile({url:"/upload",filePath:"mock"})
      ])
      const switched = http.switchKindergartenSession(2)
      await Promise.resolve()
      calls[2].success({statusCode:200,data:{code:0,data:{token:"next",refresh_token:"second"}}})
      await switched
      for (const req of calls.slice(0,2)) req.success({statusCode,data:{code:0,data:{}}})
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(calls.length,3)
      for (const r of await pending) assert.equal(r.reason?.code,"SESSION_CHANGED")
      assert.equal(auth.getToken(),"next")
    })
  }
  test(app + " 换人后迟到续期不覆盖登录", async () => {
    const {auth,http,calls} = setup(app)
    const pending = assert.rejects(http.requestWithAuth({url:"/mock"}),{code:"SESSION_CHANGED"})
    calls[0].success({statusCode:401,data:{code:40100}})
    await new Promise(resolve => setImmediate(resolve))
    auth.clearAuth()
    auth.setToken("other")
    calls[1].success({statusCode:200,data:{code:0,data:{token:"stale",refresh_token:"stale"}}})
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(auth.getToken(),"other")
    await pending
  })
}
