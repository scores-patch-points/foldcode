// The renderer cannot call a foldbase directly: foldbase sends no CORS headers, being a private sibling of the app
// that owns it. This is that app's side — the main process makes the request and hands back status and body.

export type RelayRequest = {
  url: string
  method: string
  path: string
  headers: Record<string, string>
  body?: string
}

export type RelayResponse = { status: number; contentType: string; body: string }

/** The managed instance's origin and the token the main process adds for it; the renderer never holds either. */
export type ManagedTarget = { origin: string; token: () => string }

const METHODS = new Set(["GET", "POST", "PUT"])

// Only foldbase's own surface: liveness, the data and control planes, and the admin plane.
const SURFACE = /^\/(healthz|v1\/[A-Za-z0-9_\-./%?=&]*|admin\/(reload|rebuild))(\?.*)?$/

const FORBIDDEN_HEADERS = new Set(["host", "connection", "content-length", "cookie", "origin", "referer", "transfer-encoding"])

export class RelayRejected extends Error {}

export function plan(request: RelayRequest, managed?: ManagedTarget) {
  const base = (() => {
    try {
      return new URL(request.url)
    } catch {
      throw new RelayRejected("instance url is not a URL")
    }
  })()

  if (base.protocol !== "http:" && base.protocol !== "https:") throw new RelayRejected("instance url must be http or https")
  if (base.username || base.password) throw new RelayRejected("instance url must not carry credentials")
  if (!METHODS.has(request.method)) throw new RelayRejected(`method ${request.method} is not part of foldbase's API`)
  if (!SURFACE.test(request.path) || request.path.includes("..")) throw new RelayRejected("path is not part of foldbase's API")

  const target = new URL(request.path, base.origin)

  if (target.origin !== base.origin) throw new RelayRejected("path escapes the instance")

  const headers = Object.fromEntries(
    Object.entries(request.headers).filter(([name]) => !FORBIDDEN_HEADERS.has(name.toLowerCase())),
  )

  // Credentials for the managed instance replace whatever the renderer sent; other instances get only what the user typed.
  if (managed && target.origin === managed.origin) {
    for (const name of Object.keys(headers)) if (name.toLowerCase() === "authorization") delete headers[name]
    headers.Authorization = `Bearer ${managed.token()}`
  }

  return { target: target.toString(), init: { method: request.method, headers, body: request.method === "GET" ? undefined : request.body } }
}

export async function relay(
  request: RelayRequest,
  managed?: ManagedTarget,
  send: typeof fetch = fetch,
): Promise<RelayResponse> {
  try {
    const { target, init } = plan(request, managed)
    const response = await send(target, { ...init, signal: AbortSignal.timeout(30_000), redirect: "manual" })

    return {
      status: response.status,
      contentType: response.headers.get("content-type") ?? "application/json",
      body: await response.text(),
    }
  } catch (error) {
    // Status 0 is "no HTTP answer": the renderer turns it into an error with this message.
    return { status: 0, contentType: "text/plain", body: error instanceof Error ? error.message : String(error) }
  }
}
