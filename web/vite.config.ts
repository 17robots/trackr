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
              name: "codemirror-vim",
              test: /node_modules[\\/]@replit[\\/]codemirror-vim[\\/]/,
            },
            {
              name: "codemirror",
              test: /node_modules[\\/](@codemirror|@lezer|crelt|style-mod|w3c-keyname)[\\/]/,
            },
            {
              name: "collection",
              test: /src[\\/](collection[\\/]|CollectionViews\.tsx)/,
            },
            {
              name: "page-view",
              test: /src[\\/](NodePageView\.tsx|PageBody\.tsx|PagePropertiesPanel\.tsx|docEmbeds\.ts|markdownHelpers\.ts|canvas[\\/])/,
            },
          ],
        },
      },
    },
  },
});
