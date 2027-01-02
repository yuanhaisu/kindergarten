import { defineConfig } from "vite"
import uni from "@dcloudio/vite-plugin-uni"
import { transformSync } from "@babel/core"
import blockScoping from "@babel/plugin-transform-block-scoping"

// 微信还会二次降级 async。压缩前先处理块级绑定，避免重名局部变量遮住模块和页面引用。
const wechatAsyncScope = {
  name: "wechat-async-scope",
  apply: "build",
  renderChunk(code) {
    if (process.env.UNI_PLATFORM !== "mp-weixin" || !/\basync\b/.test(code)) return null
    const { code: result, map } = transformSync(code, {
      babelrc: false, configFile: false, sourceType: "unambiguous",
      sourceMaps: true, plugins: [blockScoping]
    })
    return { code: result, map }
  }
}

export default defineConfig({
  // Compile shared policy data without loading the website's generated Nuxt tsconfig.
  esbuild: { tsconfigRaw: "{}" },
  plugins: [uni(), wechatAsyncScope]
})
