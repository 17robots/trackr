import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import pkg from "./package.json" with { type: "json" };

export default defineConfig({
  plugins: [solid()],
  define: {
    __TRACKR_APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5173,
    fs: {
      allow: [".."],
    },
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
              name: "codemirror-vim",
              test: /node_modules[\\/]@replit[\\/]codemirror-vim[\\/]/,
            },
            {
              name: "codemirror",
              test: /node_modules[\\/](@codemirror|@lezer|crelt|style-mod|w3c-keyname)[\\/]/,
            },
            {
              name: "markdown-core",
              test: /[\\/]src[\\/](markdownHelpers|mediaEmbeds|mermaidRender|mathRender|vaultGraph)\.ts$/,
            },
            {
              name: "page-shell",
              test: /[\\/]src[\\/](NodePageView|PageBody|PagePropertiesPanel|PageHeader|PageMenu|docEmbeds)\.tsx?$/,
            },
            {
              name: "modals-shell",
              test: /[\\/]src[\\/]AppModals\.tsx$/,
            },
          ],
        },
      },
    },
  },
});
