import { resolveClientScope } from "../utils/client-scope.mjs"
import { dedicated } from "../dedicated.js"

// 客户端注册表（#163）：app_id 由 VITE_APP_ID 注入，缺省回落到构建内置值。
// 与 src/manifest.json 的 mp-weixin.appid 保持一致（测试会校验）。
// 专属构建同时注入应用和版本，编译器可据此移除共享默认值。
const CLIENT_SCOPE = resolveClientScope(import.meta.env, import.meta.env.VITE_APP_ID && import.meta.env.VITE_CLIENT_VERSION ? {
  fallbackAppId: import.meta.env.VITE_APP_ID,
  fallbackVersion: import.meta.env.VITE_CLIENT_VERSION
} : {
  fallbackAppId: "wxdeb4de82650bc2a9",
  fallbackVersion: "0.1.0"
})

const ENV_CONFIG = {
  development: {
    baseURL: import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8080/api/v1",
    uploadURL: import.meta.env.VITE_UPLOAD_URL || "http://127.0.0.1:8080/api/v1/common/upload",
    siteURL: import.meta.env.VITE_SITE_URL || "http://127.0.0.1:3000",
    appId: CLIENT_SCOPE.appId,
    clientVersion: CLIENT_SCOPE.clientVersion,
    env: "development",
    envName: "开发环境"
  },
  test: {
    baseURL: import.meta.env.VITE_API_BASE_URL || "https://test-api.nurtureplanet.cn/api/v1",
    uploadURL: import.meta.env.VITE_UPLOAD_URL || "https://test-api.nurtureplanet.cn/api/v1/common/upload",
    siteURL: import.meta.env.VITE_SITE_URL || "https://test-www.nurtureplanet.cn",
    appId: CLIENT_SCOPE.appId,
    clientVersion: CLIENT_SCOPE.clientVersion,
    env: "test",
    envName: "测试环境"
  },
  production: {
    baseURL: import.meta.env.VITE_API_BASE_URL || "https://api.nurtureplanet.cn/api/v1",
    uploadURL: import.meta.env.VITE_UPLOAD_URL || "https://api.nurtureplanet.cn/api/v1/common/upload",
    siteURL: import.meta.env.VITE_SITE_URL || "https://www.nurtureplanet.cn",
    appId: CLIENT_SCOPE.appId,
    clientVersion: CLIENT_SCOPE.clientVersion,
    env: "production",
    envName: "生产环境"
  }
}

function getCurrentEnv() {
  return import.meta.env.VITE_ENV || import.meta.env.MODE || "development"
}

const currentEnv = getCurrentEnv()
if (dedicated && (dedicated.role !== "teacher" || dedicated.app_id !== CLIENT_SCOPE.appId ||
    dedicated.release_version !== CLIENT_SCOPE.clientVersion ||
    !((dedicated.environment === "staging" && currentEnv === "test") ||
      (dedicated.environment === "production" && currentEnv === "production")))) {
  throw new Error("专属应用构建配置不匹配")
}
const config = { ...(ENV_CONFIG[currentEnv] || ENV_CONFIG.development), dedicated: !!dedicated }

export default config
export { ENV_CONFIG, currentEnv }
