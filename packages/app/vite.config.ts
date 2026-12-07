import { sentryVitePlugin } from "@sentry/vite-plugin"
import { fileURLToPath } from "node:url"
import { defineConfig, type Plugin } from "vite"
import { createTranscriber, findTools } from "../desktop/src/main/host/transcribe"
import { createReader, readerRoute } from "../desktop/src/main/host/reader"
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
// Ask's reader for `vite dev`: the same host module the desktop app uses.
const hostReaderRelay: Plugin = {
  name: "foldbase-reader",
  configureServer(server) {
    const reader = createReader({ execPath: "node", record: process.env.FOLDBASE_READER_RECORD === "1" })
    server.httpServer?.once("close", () => reader.stop())
    server.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`)
      const route = readerRoute(url.pathname)
      if (!route) return next()
      // only this page may speak to it: another site open in the same browser is refused
      if (req.headers.origin && req.headers.origin !== url.origin) return res.writeHead(403).end()
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const reply = await reader.handle(
        route,
        new Request(url, {
          method: req.method,
          headers: { "content-type": String(req.headers["content-type"] ?? "") },
          body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
        }),
      )
      res.writeHead(reply.status, Object.fromEntries(reply.headers))
      res.end(await reply.text())
    })
  },
}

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

// Dev only: the same background transcriber the desktop app runs, so the browser preview can transcribe as the desktop app does.
const hostTranscribeRelay: Plugin = {
  name: "host-transcribe-relay",
  configureServer(server) {
    const transcriber = createTranscriber({ find: () => findTools({ env: process.env }) })

    server.middlewares.use("/__host-transcribe", async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost")
      const job = url.searchParams.get("job") ?? ""
      const send = (body: unknown) => {
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify(body))
      }

      if (url.pathname === "/available") return send(transcriber.available())
      if (url.pathname === "/start" && req.method === "POST") {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        return send(transcriber.start(new Uint8Array(Buffer.concat(chunks)), url.searchParams.get("lang") ?? "en"))
      }
      if (url.pathname === "/status") {
        const status = transcriber.status(job)
        return send({ ...status, wav: status.wav ? Buffer.from(status.wav).toString("base64") : undefined })
      }
      if (url.pathname === "/cancel" && req.method === "POST") return send(transcriber.cancel(job) ?? {})
      res.statusCode = 404
      res.end()
    })
  },
}

export default defineConfig({
  plugins: [
    hostReaderRelay,
    hostFetchRelay,
    hostTranscribeRelay,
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
