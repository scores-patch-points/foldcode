import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"

// The real reader for the embedded Foldbase's Ask: the core chat server (Zenodotus native/chat), run on this computer and reached
// by the page at ./reader/. It is started the first time the page looks for it, told to keep everything local before anything else is
// passed to it. When the app is at work it records to the person's pharos log; a development run keeps a log that is removed.

const PASS = new Set(["/api/state", "/api/chat", "/api/new"])
const MAX_BODY = 40_000

export type ReaderOptions = {
  env?: Record<string, string | undefined>
  home?: string
  execPath?: string
  start?: typeof spawn
  fetch?: typeof fetch
  exists?: (file: string) => boolean
  wait?: (ms: number) => Promise<unknown>
  port?: number
  limit?: number
  /** the app doing its work: the reader records to the person's own pharos log. Off only for development and tests. */
  record?: boolean
}

export function readerPaths(env: Record<string, string | undefined>, home: string) {
  const zenodotus = env.ZENODOTUS || path.join(home, "Downloads", "workspace", "chat-today", "zenodotus-reader")
  return {
    server: path.join(zenodotus, "native", "chat", "server.mjs"),
    priors: env.KHORA_PRIORS_DIR || path.join(home, "nexus", "priors-data", "janus"),
    pharos: env.PHAROS_HOME || path.join(zenodotus, "..", "pharos"),
  }
}

/** the path after /reader, when a request is for the reader; undefined for any other file */
export function readerRoute(pathname: string) {
  const at = pathname.indexOf("/foldbase-app/reader/")
  return at < 0 ? undefined : pathname.slice(at + "/foldbase-app/reader".length)
}

export function createReader(options: ReaderOptions = {}) {
  const env = options.env ?? process.env
  const exists = options.exists ?? existsSync
  const call = options.fetch ?? fetch
  const wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const port = options.port ?? Number(env.READER_PORT || 4871)
  const paths = readerPaths(env, options.home ?? homedir())
  const door = (route: string, init?: RequestInit) => call(`http://127.0.0.1:${port}${route}`, init)
  let child: ReturnType<typeof spawn> | undefined
  let log: string | undefined
  let ready: Promise<boolean> | undefined
  let up = false

  const stop = () => {
    child?.kill()
    child = undefined
    ready = undefined
    up = false
    if (log) rmSync(log, { recursive: true, force: true })
    log = undefined
  }

  const begin = async () => {
    if (![paths.server, paths.priors, paths.pharos].every(exists)) return false
    // The app at work keeps its record: the reader's own default log under ~/.pharos, which is never removed here.
    // A development or test run keeps a log of its own that goes when it ends.
    log = options.record ? undefined : mkdtempSync(path.join(tmpdir(), "ask-reader-"))
    const scratch = log ? { CHAT_PHAROS_DIR: log, PHAROS: path.join(log, "gate") } : {}
    child = (options.start ?? spawn)(options.execPath ?? process.execPath, [paths.server], {
      stdio: "ignore",
      env: {
        ...env,
        ELECTRON_RUN_AS_NODE: "1",
        PORT: String(port),
        ...scratch,
        KHORA_PRIORS_DIR: paths.priors,
        PHAROS_HOME: paths.pharos,
        HL_DOOR: "http://127.0.0.1:1",
        FOLD_PHRASES: "1",
      },
    })
    child.on?.("exit", () => {
      ready = undefined
      up = false
    })
    // the reader reads its language data before it answers: about a minute on a cold start, so it is given three
    for (let attempt = 0; attempt < 360; attempt++) {
      try {
        await door("/api/state")
        // Nothing is passed on until the reader has been told that nothing it hears goes out.
        const privacy = await door("/api/privacy", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode: "local" }),
        })
        if (privacy.ok) return true
        break
      } catch {
        await wait(500)
      }
    }
    stop()
    return false
  }

  return {
    stop,
    /** resolves when a start that is under way has finished */
    settled: () => ready ?? Promise.resolve(up),
    async handle(route: string, request: Request): Promise<Response> {
      if (!PASS.has(route)) return new Response(null, { status: 403 })
      const post = request.method === "POST"
      if (post && !request.headers.get("content-type")?.includes("application/json"))
        return new Response(null, { status: 415 })
      const body = post ? await request.text() : undefined
      if (body && body.length > MAX_BODY) return new Response(null, { status: 413 })
      // The page never waits for the reader to start (about a minute): it is started in the background and the page is told,
      // at once, that it is not here yet, so it answers by quoting and finds the reader the next time it looks.
      if (up !== true) {
        if (!ready) {
          if (![paths.server, paths.priors, paths.pharos].every(exists)) return new Response(null, { status: 404 })
          ready = begin().then((ok) => {
            up = ok
            if (!ok) ready = undefined
            return ok
          })
        }
        return new Response(null, { status: 503 })
      }
      try {
        // a reader that does not answer must not leave the page waiting for ever: after this it is stopped (the next question
        // starts a fresh one) and the page is told, so it can quote the files instead
        const reply = await door(route, {
          method: request.method,
          headers: { "content-type": "application/json" },
          body,
          signal: AbortSignal.timeout(options.limit ?? 20_000),
        })
        return new Response(await reply.text(), {
          status: reply.status,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        })
      } catch (error) {
        if (error instanceof Error && error.name === "TimeoutError") stop()
        return new Response(null, { status: 502 })
      }
    },
  }
}
