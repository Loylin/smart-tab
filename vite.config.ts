import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import electron from "vite-plugin-electron/simple";

export default defineConfig({
  plugins: [
    vue(),
    electron({
      main: {
        build: { rollupOptions: { external: ["electron"] } },
      },
      preload: {
        build: { rollupOptions: { external: ["electron"] } },
      },
      renderer: {},
    }),
  ],
});
