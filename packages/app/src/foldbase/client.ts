export type FoldbaseConfig = {
  url: string
  tenant: string
  token?: string
  uid?: string
  role?: string
}

export type StoredEvent = {
  id: string
  tenant: string
  streamId: string
  streamType: string
  type: string
  actor?: string
  version: number
  globalSeq: number
  recordedAt: number
  payload: unknown
  metadata: unknown
}

export type QueryBody = {
  select?: string[]
  where?: unknown
  sort?: string[]
  limit?: number
  offset?: number
}

export class FoldbaseError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export const defaultConfig: FoldbaseConfig = { url: "http://localhost:3001", tenant: "demo" }

/** The desktop main process relays requests (see Platform.foldbase); set once at startup when it is available. */
export type Relay = (request: {
  url: string
  method: string
  path: string
  headers: Record<string, string>
  body?: string
}) => Promise<{ status: number; contentType: string; body: string }>

let relay: Relay | undefined

export const useRelay = (next: Relay | undefined) => {
  relay = next
}

/**
 * Foldbase sends no CORS headers: it is meant to be a private sibling of the app that owns it. In
 * `vite dev` the browser therefore goes through the dev server's `/__foldbase` relay; the desktop
 * build must relay through its main process instead.
 */
export function route(config: FoldbaseConfig, path: string) {
  const base = config.url.replace(/\/+$/, "")
  if (import.meta.env?.DEV && typeof location !== "undefined" && new URL(base, location.href).origin !== location.origin)
    return { url: `/__foldbase${path}`, extra: { "X-Foldbase-Target": base } as Record<string, string> }
  return { url: base + path, extra: {} as Record<string, string> }
}

export function headers(config: FoldbaseConfig) {
  return {
    "Content-Type": "application/json",
    "X-Tenant-ID": config.tenant,
    ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
    ...(config.uid ? { "X-Auth-Uid": config.uid } : {}),
    ...(config.role ? { "X-Auth-Role": config.role } : {}),
  }
}

async function call<T>(config: FoldbaseConfig, path: string, init?: RequestInit): Promise<T> {
  if (relay) {
    const response = await relay({
      url: config.url,
      method: init?.method ?? "GET",
      path,
      headers: headers(config),
      body: typeof init?.body === "string" ? init.body : undefined,
    })
    if (response.status === 0) throw new FoldbaseError(0, response.body)
    if (response.status < 200 || response.status >= 300) throw new FoldbaseError(response.status, response.body)
    return (response.body ? JSON.parse(response.body) : undefined) as T
  }
  const target = route(config, path)
  const response = await fetch(target.url, {
    ...init,
    headers: { ...headers(config), ...target.extra, ...init?.headers },
  })
  const text = await response.text()
  if (!response.ok) throw new FoldbaseError(response.status, text || response.statusText)
  return (text ? JSON.parse(text) : undefined) as T
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) })
const put = (body: unknown): RequestInit => ({ method: "PUT", body: JSON.stringify(body) })

export const foldbase = {
  health: (c: FoldbaseConfig) => call<{ ok: true; service: "foldbase"; projections: string[] }>(c, "/healthz"),
  events: (c: FoldbaseConfig, opts: { fromGlobalSeq?: number; type?: string; limit?: number } = {}) => {
    const q = new URLSearchParams()
    if (opts.fromGlobalSeq !== undefined) q.set("fromGlobalSeq", String(opts.fromGlobalSeq))
    if (opts.type) q.set("type", opts.type)
    if (opts.limit !== undefined) q.set("limit", String(opts.limit))
    const qs = q.toString()
    return call<StoredEvent[]>(c, `/v1/events${qs ? `?${qs}` : ""}`)
  },
  stream: (c: FoldbaseConfig, streamId: string) => call<StoredEvent[]>(c, `/v1/streams/${encodeURIComponent(streamId)}`),
  streamVersion: (c: FoldbaseConfig, streamId: string) =>
    call<{ version: number }>(c, `/v1/streams/${encodeURIComponent(streamId)}/version`),
  query: (c: FoldbaseConfig, name: string, body: QueryBody = {}) =>
    call<{ rows: Record<string, unknown>[]; limit: number; offset: number }>(
      c,
      `/v1/query/${encodeURIComponent(name)}`,
      post(body),
    ),
  append: (
    c: FoldbaseConfig,
    streamId: string,
    input: { expectedVersion: number; streamType?: string; events: { type: string; streamId: string; actor?: string; payload: unknown }[] },
  ) => call<{ events: StoredEvent[]; version: number; projected: boolean }>(c, `/v1/streams/${encodeURIComponent(streamId)}`, post(input)),
  putProjection: (c: FoldbaseConfig, definition: unknown) => call<{ ok: boolean }>(c, "/v1/projections", put(definition)),
  putPolicy: (c: FoldbaseConfig, definition: unknown) => call<{ ok: boolean }>(c, "/v1/policies", put(definition)),
  rebuild: (c: FoldbaseConfig, projection?: string) =>
    call<unknown>(c, "/admin/rebuild", post(projection ? { name: projection } : {})),
}

/**
 * Live tail of the tenant log. In a browser this is SSE (EventSource cannot send headers, so it reads the stream with
 * fetch). Through the desktop relay, which answers whole responses, it follows the log by polling its cursor instead.
 */
export async function tail(
  config: FoldbaseConfig,
  opts: { fromGlobalSeq?: number; type?: string; signal: AbortSignal; onEvent: (event: StoredEvent) => void },
) {
  if (relay) {
    let cursor = opts.fromGlobalSeq ?? 0
    while (!opts.signal.aborted) {
      const events = await foldbase.events(config, { fromGlobalSeq: cursor, type: opts.type, limit: 500 })
      for (const event of events) {
        opts.onEvent(event)
        cursor = Math.max(cursor, event.globalSeq)
      }
      if (!events.length) await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    return
  }
  const q = new URLSearchParams()
  if (opts.fromGlobalSeq !== undefined) q.set("fromGlobalSeq", String(opts.fromGlobalSeq))
  if (opts.type) q.set("type", opts.type)
  const target = route(config, `/v1/subscribe?${q}`)
  const response = await fetch(target.url, {
    headers: { ...headers(config), ...target.extra, Accept: "text/event-stream" },
    signal: opts.signal,
  })
  if (!response.ok || !response.body) throw new FoldbaseError(response.status, await response.text())
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  while (true) {
    const { done, value } = await reader.read()
    if (done) return
    buffer += value
    const frames = buffer.split("\n\n")
    buffer = frames.pop() ?? ""
    for (const frame of frames) {
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n")
      if (data) opts.onEvent(JSON.parse(data) as StoredEvent)
    }
  }
}
