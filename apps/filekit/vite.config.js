import { defineConfig } from "vite";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    sourcemap: true,
    rollupOptions: {
      input: {
        index: resolve(projectRoot, "index.html"),
        library: resolve(projectRoot, "library.html")
      }
    }
  },
  server: { host: "127.0.0.1" }
});
