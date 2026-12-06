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

// Dev only: lets the embedded Foldbase app read another site's calendar feed, as the desktop app does for it.
const hostFetchRelay: Plugin = {
  name: "host-fetch-relay",
  configureServer(server) {
    server.middlewares.use("/__host-fetch", async (req, res) => {
      res.setHeader("content-type", "application/json")
      const target = new URL(req.url ?? "", "http://localhost").searchParams.get("url") ?? ""
      const reply = (status: number, contentType: string, body: string) =>
        res.end(JSON.stringify({ status, contentType, body }))
      if (!/^https?:\/\/[^/\s@]+/i.test(target))
        return reply(0, "text/plain", "Only http and https addresses can be read.")
      const upstream = await fetch(target, { signal: AbortSignal.timeout(20_000) }).catch((error: Error) => error)
      if (upstream instanceof Error) return reply(0, "text/plain", upstream.message)
      reply(
        upstream.status,
        upstream.headers.get("content-type") ?? "text/plain",
        (await upstream.text()).slice(0, 5 * 1024 * 1024),
      )
    })
  },
}

export default defineConfig({
  plugins: [
    hostFetchRelay,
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
