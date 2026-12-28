import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"

export const app = {
  app_id:"wx0000000000000021", peer_app_id:"wx0000000000000022", environment:"staging",
  release_version:"v2", kindergarten_id:31, role:"teacher", name:"甲园老师", color:"#173220", logo:"/static/dedicated/logo.png"
}
export const invite = "0123456789abcdef"
export function login(bound = true) {
  return {user:{ id:bound ? 9 : 7, roles:bound ? [{role:"teacher",kindergarten_id:31}] : [] },
    token:bound ? "demo" : "pending",refresh_token:"demo",current_policy_version:"v2"}
}

export function install(dedicated = app) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@/config/env") {
        return {shortCircuit:true,url:"data:text/javascript,export default "+encodeURIComponent(JSON.stringify({
          baseURL:"https://example.invalid",appId:"shared",dedicated:!!dedicated
        }))}
      }
      if (specifier === "../dedicated.js") {
        return {shortCircuit:true,url:"data:text/javascript,export const dedicated="+encodeURIComponent(JSON.stringify(dedicated))}
      }
      if (specifier.startsWith("@/")) {
        const suffix = specifier.endsWith(".mjs") ? "" : ".js"
        return {shortCircuit:true, url:new URL("../../src/"+specifier.slice(2)+suffix,import.meta.url).href}
      }
      return next(specifier,context)
    }
  })
  const requests = [], nav = [], runtime = { appId:app.app_id,envVersion:"trial",version:"" }
  const storage = new Map()
  const record = args => requests.push(args)
  globalThis.uni = {
    getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),
    request:record, uploadFile:record, showToast(){},
    login:o=>o.success({code:"demo"}),
    reLaunch:o=>{nav.push(o.url);o.complete?.()}
  }
  globalThis.wx = { getAccountInfoSync:()=>({miniProgram:runtime}) }
  return {requests,nav,storage,runtime,hooks}
}

export function setupPage(file, bindings, names) {
  const code = readFileSync(new URL("../../src/pages/"+file+".vue",import.meta.url),"utf8")
    .match(/<script setup>([\s\S]+?)<\/script>/)[1]
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm,"")
  let load
  let unload
  const args = {ref:value=>({value}),computed:fn=>({get value(){return fn()}}),
    onLoad:fn=>{load=fn},onUnload:fn=>{unload=fn},...bindings}
  const page = new Function(...Object.keys(args),code+"\nreturn {"+names+"}")(...Object.values(args))
  return {...page,load,unload}
}
