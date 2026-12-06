import { createHmac } from "node:crypto"
import { describe, expect, test } from "bun:test"
import { resolveBinary } from "./binary"
import { plan, relay, type RelayRequest } from "./relay"
import { mintServiceToken } from "./token"

const request = (over: Partial<RelayRequest> = {}): RelayRequest => ({
  url: "http://127.0.0.1:3001",
  method: "GET",
  path: "/healthz",
  headers: { "X-Tenant-ID": "demo" },
  ...over,
})

describe("relay request validation", () => {
  const rejected: [string, Partial<RelayRequest>][] = [
    ["non-http instance", { url: "file:///etc/passwd" }],
    ["credentials in the instance url", { url: "http://u:p@127.0.0.1:3001" }],
    ["not a url", { url: "nope" }],
    ["method outside the API", { method: "DELETE" }],
    ["path outside the API", { path: "/etc/passwd" }],
    ["unlisted admin path", { path: "/admin/anything" }],
    ["dot-dot traversal", { path: "/v1/../admin/x" }],
    ["protocol-relative escape", { path: "//evil.test/v1/x" }],
  ]

  test.each(rejected)("rejects %s", async (_name, over) => {
    const sent: string[] = []
    const response = await relay(request(over), undefined, (async (url: string) => (sent.push(url), new Response("x"))) as unknown as typeof fetch)

    expect(response.status).toBe(0)
    expect(sent).toEqual([])
  })

  test.each([
    ["liveness", { path: "/healthz" }],
    ["log read with query", { path: "/v1/events?fromGlobalSeq=3&limit=10" }],
    ["query", { method: "POST", path: "/v1/query/tasks", body: "{}" }],
    ["rebuild", { method: "POST", path: "/admin/rebuild", body: "{}" }],
  ] as [string, Partial<RelayRequest>][])("allows %s", (_name, over) => {
    expect(() => plan(request(over))).not.toThrow()
  })

  test("drops headers the renderer must not control and never sends a GET body", () => {
    const { init } = plan(request({ headers: { Cookie: "a=b", Origin: "x", Host: "y", "X-Tenant-ID": "demo" }, body: "ignored" }))

    expect(init.headers).toEqual({ "X-Tenant-ID": "demo" })
    expect(init.body).toBeUndefined()
  })

  test("maps a network failure to status 0 with its message", async () => {
    const response = await relay(request(), undefined, (async () => {
      throw new Error("ECONNREFUSED")
    }) as unknown as typeof fetch)

    expect(response).toMatchObject({ status: 0, body: "ECONNREFUSED" })
  })
})

describe("managed instance credentials", () => {
  const managed = { origin: "http://127.0.0.1:4010", token: () => "minted" }

  test("adds the token for the managed origin only, replacing whatever the renderer sent", () => {
    const own = plan(request({ url: managed.origin, headers: { authorization: "Bearer renderer" } }), managed)
    const other = plan(request({ url: "http://127.0.0.1:4011", headers: { Authorization: "Bearer typed" } }), managed)

    expect(own.init.headers).toEqual({ Authorization: "Bearer minted" })
    expect(other.init.headers).toEqual({ Authorization: "Bearer typed" })
  })

  test("service token is a verifiable HS256 JWT with type service and an expiry", () => {
    const token = mintServiceToken("s3cret", 1_000, 60)
    const [head, body, signature] = token.split(".")

    expect(signature).toBe(createHmac("sha256", "s3cret").update(`${head}.${body}`).digest("base64url"))
    expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "HS256", typ: "JWT" })
    expect(JSON.parse(Buffer.from(body, "base64url").toString())).toMatchObject({ type: "service", exp: 1_060 })
  })
})

describe("binary resolution", () => {
  const exists = (...found: string[]) => (path: string) => found.includes(path)

  test("prefers FOLDBASE_BIN, then packaged resources, then development resources", () => {
    const base = { developmentResourcesRoot: "/dev", resourcesPath: "/app/Resources" }

    expect(resolveBinary({ ...base, env: { FOLDBASE_BIN: "/x/fb" }, exists: exists("/x/fb", "/app/Resources/foldbase", "/dev/foldbase") })).toBe("/x/fb")
    expect(resolveBinary({ ...base, env: {}, exists: exists("/app/Resources/foldbase", "/dev/foldbase") })).toBe("/app/Resources/foldbase")
    expect(resolveBinary({ ...base, env: {}, exists: exists("/dev/foldbase") })).toBe("/dev/foldbase")
    expect(resolveBinary({ ...base, env: {}, exists: exists() })).toBeUndefined()
  })
})
