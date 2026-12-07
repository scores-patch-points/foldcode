import { spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"

// The chat behind the embedded Foldbase's Ask: The Fold's own chat, run on this computer and reached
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

// The chat is The Fold's own, started by the-fold/bin/fold.mjs, the program that starts it everywhere; it finds its engine
// beside a folder it is pointed at, so each run makes one holding links to these checkouts (as the chat's serve-reader.mjs does).
export function readerPaths(
  env: Record<string, string | undefined>,
  home: string,
  exists: (file: string) => boolean = existsSync,
) {
  const beside = path.join(home, "Downloads", "workspace", "chat-today")
  const fold = env.THE_FOLD || path.join(beside, "the-fold")
  const zenodotus = env.ZENODOTUS || path.join(beside, "zenodotus-reader")
  const reader = path.join(beside, "penelope-reader")
  return {
    server: path.join(fold, "bin", "fold.mjs"),
    engine: path.join(zenodotus, "native", "chat", "server.mjs"),
    priors: env.KHORA_PRIORS_DIR || path.join(home, "nexus", "priors-data", "janus"),
    pins: {
      Zenodotus: zenodotus,
      janus: path.join(beside, "janus"),
      penelope: env.PENELOPE || (exists(reader) ? reader : path.join(beside, "penelope")),
      pharos: path.join(beside, "pharos"),
      khora: path.join(beside, "khora"),
    },
    // the table the voice's gate reads; without it the chat answers in its own words and says why
    aux:
      env.FOLD_SUPPORT_AUX ||
      [
        path.join(home, "Downloads", "workspace", "merge-2026-12-06", "Panini", "tables", "support-aux.json"),
        path.join(beside, "Panini", "tables", "support-aux.json"),
      ].find(exists),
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
  const paths = readerPaths(env, options.home ?? homedir(), exists)
  const needed = [paths.server, paths.engine, paths.priors, ...Object.values(paths.pins)]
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
    if (!needed.every(exists)) return false
    // One folder per run: the links The Fold resolves its engine through, and (unless the app is at work) the log.
    log = mkdtempSync(path.join(tmpdir(), "ask-reader-"))
    for (const [name, at] of Object.entries(paths.pins)) symlinkSync(at, path.join(log, name))
    mkdirSync(path.join(log, "base"))
    // The app at work keeps its record where The Fold records (~/.pharos), which is never removed here: only the run folder is.
    const scratch = options.record ? {} : { CHAT_PHAROS_DIR: path.join(log, "log"), PHAROS: path.join(log, "gate") }
    child = (options.start ?? spawn)(options.execPath ?? process.execPath, [paths.server], {
      stdio: "ignore",
      env: {
        ...env,
        ...scratch,
        ELECTRON_RUN_AS_NODE: "1",
        FOLD_PORT: String(port),
        FOLD_PINS_FROM: path.join(log, "base"),
        KHORA_PRIORS_DIR: paths.priors,
        FOLD_MOUTH: env.FOLD_MOUTH || env.ASK_MOUTH || "gemma2:2b",
        FOLD_MOUTH_ASKED: "1",
        ...(paths.aux ? { FOLD_SUPPORT_AUX: paths.aux } : {}),
      },
    })
    child.on?.("exit", () => {
      ready = undefined
      up = false
    })
    // the reader reads its language data before it answers: about a minute on a cold start, so it is given three
    for (let attempt = 0; attempt < 360; attempt++) {
      try {
        // The launcher answers before its chat has loaded, so a refusal now is not a refusal for good: keep asking.
        if ((await door("/api/state")).ok) {
          // Nothing is passed on until the chat has been told that nothing it hears goes out.
          const privacy = await door("/api/privacy", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ mode: "local" }),
          })
          if (privacy.ok) return true
        }
        await wait(500)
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
          if (!needed.every(exists)) return new Response(null, { status: 404 })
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
