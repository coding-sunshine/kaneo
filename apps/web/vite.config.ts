import path from "node:path";
import { brand } from "@kaneo/brand";
import babel from "@rolldown/plugin-babel";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins } from "vite-plus";
import type { Plugin } from "vite-plus";
import packageJson from "../../package.json";

const manifest = JSON.stringify(
  {
    name: brand.name,
    short_name: brand.name,
    id: "/",
    start_url: "/",
    scope: "/",
    icons: (["any", "maskable"] as const).flatMap((purpose) =>
      [192, 512].map((size) => ({
        src: `/web-app-manifest-${size}x${size}.png`,
        sizes: `${size}x${size}`,
        type: "image/png",
        purpose,
      })),
    ),
    theme_color: brand.themeColor,
    background_color: brand.backgroundColor,
    display: "standalone",
  },
  null,
  2,
);

// Fills the %BRAND_*% placeholders in index.html and serves/emits
// site.webmanifest, so the brand lives only in @kaneo/brand.
const brandPlugin: Plugin = {
  name: "kaneo-brand",
  transformIndexHtml: (html: string) =>
    html
      .replaceAll("%BRAND_NAME%", brand.name)
      .replaceAll("%BRAND_DESCRIPTION%", brand.description)
      .replaceAll("%BRAND_URL%", brand.url.replace(/\/$/, ""))
      .replaceAll("%BRAND_BACKGROUND%", brand.backgroundColor),
  configureServer(server) {
    server.middlewares.use("/site.webmanifest", (_req, res) => {
      res.setHeader("Content-Type", "application/manifest+json");
      res.end(manifest);
    });
  },
  generateBundle() {
    this.emitFile({
      type: "asset",
      fileName: "site.webmanifest",
      source: manifest,
    });
  },
};

const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;
const sentryOrg = process.env.SENTRY_ORG;
const sentryProject = process.env.SENTRY_PROJECT;
const uploadSourceMaps = Boolean(sentryAuthToken && sentryOrg && sentryProject);

export default defineConfig({
  run: {
    tasks: {
      compile: {
        command: "vp build",
        dependsOn: [
          { task: "build", from: ["dependencies", "devDependencies"] },
        ],
        cache: false,
      },
      "check:types": {
        command:
          "tsc --noEmit -p tsconfig.app.json && tsc --noEmit -p tsconfig.node.json",
        dependsOn: [
          { task: "build", from: ["dependencies", "devDependencies"] },
        ],
        // Typechecks read sources across the workspace and `auto` can't trace
        // tsc 7, so a cached result can be stale; always run them (like cli).
        cache: false,
      },
      "test:run": {
        command: "vp test run --config vitest.config.ts",
        dependsOn: [
          { task: "build", from: ["dependencies", "devDependencies"] },
        ],
        cache: false,
      },
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  base: "/",
  plugins: lazyPlugins(() => [
    tanstackRouter({
      autoCodeSplitting: true,
      // Keep co-located route tests out of the generated route tree.
      routeFileIgnorePattern: "\\.test\\.tsx?$",
    }),
    tailwindcss(),
    brandPlugin,
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    // Hidden when Sentry env vars are absent so local dev does not depend on it.
    ...(uploadSourceMaps
      ? [
          sentryVitePlugin({
            authToken: sentryAuthToken,
            org: sentryOrg,
            project: sentryProject,
            release: { name: packageJson.version },
            sourcemaps: { filesToDeleteAfterUpload: ["./dist/**/*.map"] },
          }),
        ]
      : []),
  ]),
  server: {
    host: true,
    hmr: true,
    port: 5173,
  },
  optimizeDeps: {
    exclude: ["better-auth"],
  },
  ssr: {
    noExternal: ["better-auth"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@i18n": path.resolve(__dirname, "../../i18n"),
    },
  },
  build: {
    // Generate maps only for private symbolication, then delete after upload.
    // "hidden" alone still writes publicly servable .map files.
    sourcemap: uploadSourceMaps ? "hidden" : false,
    rollupOptions: {
      output: {
        // The groups below leave chunks that import each other, and a chunk
        // reading another's export at its top level ran first and crashed every
        // page ("reading 'extend'"). This runs module bodies in source order
        // whatever the chunk layout. pnpm web:build:check catches a regression.
        strictExecutionOrder: true,
        // Route-level lazy loading stays; this only merges the hundreds of
        // tiny shared chunks a cold load would otherwise fetch one by one.
        codeSplitting: {
          groups: [
            // What the entry already imports statically, in a few files
            // instead of one per module.
            {
              name: "vendor",
              test: /[\\/]node_modules[\\/]/,
              tags: ["$initial"],
              priority: 40,
            },
            { name: "app", tags: ["$initial"], priority: 30 },
            // Each icon compiles to a few hundred bytes.
            {
              name: "icons",
              test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
              priority: 20,
            },
            // Code shared by lazy routes, grouped by the routes that use it;
            // a group too small to be worth a request joins its neighbour.
            // Shiki grammars import each other (cpp embeds glsl and regexp);
            // merged into shared groups they ran before their imports and
            // crashed the app on load ("t is not iterable").
            {
              name: "shared",
              test: (id: string) =>
                !/[\\/]@shikijs[\\/](langs|themes)[\\/]/.test(id),
              minShareCount: 2,
              entriesAware: true,
              entriesAwareMergeThreshold: 20_000,
              priority: 10,
            },
          ],
        },
      },
    },
    commonjsOptions: {
      include: [/better-auth/, /node_modules/],
      transformMixedEsModules: true,
    },
    target: "esnext",
  },
});
