import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";

export default defineConfig({
  plugins: [solid()],
  server: {
    port: 5173,
  },
  build: {
    rolldownOptions: {
      output: {
        // Keep third-party code in long-lived chunks so app updates do not
        // invalidate it in the browser cache. CodeMirror stays lazy: only the
        // page editor imports it.
        codeSplitting: {
          groups: [
            { name: "solid", test: /node_modules[\\/](solid-js|@solidjs)[\\/]/ },
            {
              name: "codemirror",
              test: /node_modules[\\/](@codemirror|@lezer|@replit|crelt|style-mod|w3c-keyname)[\\/]/,
            },
          ],
        },
      },
    },
  },
});
