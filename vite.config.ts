import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import electron from "vite-plugin-electron";
import { notBundle } from "vite-plugin-electron/plugin";

export default defineConfig({
  plugins: [
    vue(),
    electron({
      entry: "electron/main.ts",
      vite: {
        plugins: [notBundle()],
      },
    }),
    electron({
      entry: "electron/preload.ts",
      vite: {
        build: {
          rolldownOptions: {
            output: { format: "cjs" },
          },
        },
      },
    }),
  ],
});
