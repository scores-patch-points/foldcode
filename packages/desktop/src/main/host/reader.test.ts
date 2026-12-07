import { expect, test } from "bun:test"
import { createReader, readerPaths, readerRoute } from "./reader"

const json = (route: string, body?: string, type = "application/json") =>
  new Request("oc://renderer/foldbase-app/reader" + route, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "content-type": type },
    body,
  })

function fake(options: { missing?: boolean; privacy?: number } = {}) {
  const calls: string[] = []
  const spawned: { env: Record<string, string | undefined> }[] = []
  const reader = createReader({
    env: {},
    home: "/h",
    exists: () => !options.missing,
    wait: async () => {},
    start: ((_cmd: string, _args: string[], opts: { env: Record<string, string> }) => {
      spawned.push(opts)
      return { kill() {}, on() {} }
    }) as never,
    fetch: (async (url: string, init?: RequestInit) => {
      const route = new URL(url).pathname
      calls.push(`${init?.method ?? "GET"} ${route}`)
      if (route === "/api/privacy") return new Response("{}", { status: options.privacy ?? 200 })
      return new Response(JSON.stringify({ route }), { status: 200 })
    }) as typeof fetch,
  })
  return { reader, calls, spawned }
}

test("only the reader's own paths are the reader's", () => {
  expect(readerRoute("/foldbase-app/reader/api/chat")).toBe("/api/chat")
  expect(readerRoute("/foldbase-app/index.html")).toBeUndefined()
  expect(readerPaths({}, "/h").priors).toBe("/h/nexus/priors-data/janus")
})

test("it starts once, is told to keep everything local first, then passes the page's words", async () => {
  const { reader, calls, spawned } = fake()
  expect((await reader.handle("/api/state", json("/api/state"))).status).toBe(503) // at once, while it starts
  await reader.settled()
  await reader.handle("/api/new", json("/api/new", "{}"))
  const reply = await reader.handle("/api/chat", json("/api/chat", '{"message":"hi"}'))
  expect(await reply.json()).toEqual({ route: "/api/chat" })
  expect(spawned.length).toBe(1)
  expect(calls.indexOf("POST /api/privacy")).toBeLessThan(calls.indexOf("POST /api/new"))
  expect(spawned[0]!.env.FOLD_PINS_FROM).toContain("ask-reader-")
  expect(spawned[0]!.env.FOLD_PORT).toBeDefined()
  reader.stop()
})

test("if it will not promise to stay local, nothing is passed to it", async () => {
  const { reader, calls } = fake({ privacy: 500 })
  await reader.handle("/api/chat", json("/api/chat", '{"message":"secret"}'))
  expect(await reader.settled()).toBe(false)
  expect(calls).not.toContain("POST /api/chat")
})

test("without the reader on this computer the page is told there is none", async () => {
  const { reader, spawned } = fake({ missing: true })
  expect((await reader.handle("/api/state", json("/api/state"))).status).toBe(404)
  expect(spawned.length).toBe(0)
})

test("other paths, other content and oversized bodies are refused", async () => {
  const { reader } = fake()
  expect((await reader.handle("/api/privacy", json("/api/privacy", "{}"))).status).toBe(403)
  expect((await reader.handle("/api/chat", json("/api/chat", "x", "text/plain"))).status).toBe(415)
  expect((await reader.handle("/api/chat", json("/api/chat", "x".repeat(40_001)))).status).toBe(413)
})

test("a reader that stops answering is given up on and stopped, so the page can go on", async () => {
  let killed = 0
  const reader = createReader({
    env: {},
    home: "/h",
    exists: () => true,
    wait: async () => {},
    limit: 30,
    start: (() => ({ kill: () => killed++, on() {} })) as never,
    fetch: (async (url: string, init?: RequestInit) => {
      if (new URL(url).pathname !== "/api/chat") return new Response("{}")
      return new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)),
      )
    }) as typeof fetch,
  })
  await reader.handle("/api/state", json("/api/state"))
  await reader.settled()
  expect((await reader.handle("/api/chat", json("/api/chat", "{}"))).status).toBe(502)
  expect(killed).toBe(1)
})

test("the app at work records to the person's log; a test run keeps one that is thrown away", async () => {
  for (const record of [true, false]) {
    let env: Record<string, string | undefined> = {}
    const reader = createReader({
      env: {},
      home: "/h",
      record,
      exists: () => true,
      wait: async () => {},
      start: ((_c: string, _a: string[], opts: { env: Record<string, string> }) => {
        env = opts.env
        return { kill() {}, on() {} }
      }) as never,
      fetch: (async () => new Response("{}")) as unknown as typeof fetch,
    })
    await reader.handle("/api/state", json("/api/state"))
    await reader.settled()
    expect(env.CHAT_PHAROS_DIR === undefined).toBe(record)
    expect(env.PHAROS === undefined).toBe(record)
    reader.stop()
  }
})

test("the page is never kept waiting while the reader starts", async () => {
  let release = () => {}
  const reader = createReader({
    env: {},
    home: "/h",
    exists: () => true,
    wait: () => new Promise<void>((resolve) => (release = resolve)),
    start: (() => ({ kill() {}, on() {} })) as never,
    fetch: (async () => {
      throw new Error("not listening yet")
    }) as unknown as typeof fetch,
  })
  const started = Date.now()
  expect((await reader.handle("/api/state", json("/api/state"))).status).toBe(503)
  expect(Date.now() - started).toBeLessThan(100)
  release()
  reader.stop()
})

test("it is The Fold's own program that is started", () => {
  const paths = readerPaths({}, "/h", () => false)
  expect(paths.server).toBe("/h/Downloads/workspace/chat-today/the-fold/bin/fold.mjs")
  expect(Object.keys(paths.pins)).toEqual(["Zenodotus", "janus", "penelope", "pharos", "khora"])
})

test("a launcher that answers before its chat is ready is waited for", async () => {
  let asked = 0
  const reader = createReader({
    env: {},
    home: "/h",
    exists: () => true,
    wait: async () => {},
    start: (() => ({ kill() {}, on() {} })) as never,
    fetch: (async () => new Response("{}", { status: ++asked < 4 ? 502 : 200 })) as unknown as typeof fetch,
  })
  await reader.handle("/api/state", json("/api/state"))
  expect(await reader.settled()).toBe(true)
  reader.stop()
})

test("the desktop app keeps no permanent record unless it is asked to", async () => {
  const source = await Bun.file(new URL("../windows/protocol.ts", import.meta.url)).text()
  expect(source).toContain('record: process.env.FOLDBASE_READER_RECORD === "1"')
  expect(source).not.toContain("record: true")
})
