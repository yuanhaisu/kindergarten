import { defineConfig } from "vite"
import uni from "@dcloudio/vite-plugin-uni"

export default defineConfig({
  // Compile shared policy data without loading the website's generated Nuxt tsconfig.
  esbuild: { tsconfigRaw: "{}" },
  plugins: [uni()]
})
