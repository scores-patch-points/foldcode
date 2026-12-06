import { sentryVitePlugin } from "@sentry/vite-plugin"
import { fileURLToPath } from "node:url"
import { defineConfig, type Plugin } from "vite"
import desktopPlugin, { channel } from "./vite.js"
import { icons } from "./vite.icons"
import { serviceWorker } from "./vite.pwa"

const sentry =
  process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT
    ? sentryVitePlugin({
        authToken: process.env.SENTRY_AUTH_TOKEN,
        org: process.env.SENTRY_ORG,
        project: process.env.SENTRY_PROJECT,
        telemetry: false,
        release: {
          name: process.env.SENTRY_RELEASE ?? process.env.VITE_SENTRY_RELEASE,
        },
        sourcemaps: {
          assets: "./dist/**",
          filesToDeleteAfterUpload: "./dist/**/*.map",
        },
      })
    : false

// Dev-only relay so the browser can reach a Foldbase instance, which sends no CORS headers.
const foldbaseRelay: Plugin = {
  name: "foldbase-relay",
  configureServer(server) {
    server.middlewares.use("/__foldbase", async (req, res) => {
      const target = req.headers["x-foldbase-target"]
      if (typeof target !== "string" || !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(target)) {
        res.statusCode = 400
        res.end("x-foldbase-target must be a loopback http(s) origin")
        return
      }
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(await Array.fromAsync(req))
      const headers = Object.fromEntries(
        Object.entries(req.headers).filter(([k, v]) => typeof v === "string" && !["host", "connection", "content-length", "x-foldbase-target"].includes(k)),
      ) as Record<string, string>
      const upstream = await fetch(target + (req.url ?? "/"), { method: req.method, headers, body }).catch(() => undefined)
      if (!upstream) {
        res.statusCode = 502
        res.end("foldbase unreachable")
        return
      }
      res.statusCode = upstream.status
      res.setHeader("content-type", upstream.headers.get("content-type") ?? "application/json")
      if (upstream.body) for await (const chunk of upstream.body) res.write(chunk)
      res.end()
    })
  },
}

export default defineConfig({
  plugins: [
    foldbaseRelay,
    desktopPlugin,
    icons(channel),
    serviceWorker(fileURLToPath(new URL("./dist", import.meta.url))),
    sentry,
  ] as any,
  server: {
    host: "0.0.0.0",
    allowedHosts: true,
    port: 3000,
  },
  build: {
    ...(process.env.VITE_OPENCODE_TEST_FIXTURES === "1"
      ? {
          rolldownOptions: {
            input: [
              "index.html",
              "e2e/utils/settings-wsl.html",
              "e2e/utils/app-direction.html",
              "e2e/utils/windows-menu.html",
            ],
          },
        }
      : {}),
    assetsDir: "_assets",
    target: "esnext",
    sourcemap: true,
  },
})
