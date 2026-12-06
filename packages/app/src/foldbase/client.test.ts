import { afterEach, expect, test } from "bun:test"
import { FoldbaseError, foldbase, headers } from "./client"

const config = { url: "http://fb.test/", tenant: "demo", token: "t", uid: "alice" }
const real = globalThis.fetch

afterEach(() => {
  globalThis.fetch = real
})

test("sends tenant, bearer and auth headers", () => {
  expect(headers(config)).toMatchObject({ "X-Tenant-ID": "demo", Authorization: "Bearer t", "X-Auth-Uid": "alice" })
  expect(headers({ url: "", tenant: "x" })).not.toHaveProperty("Authorization")
})

test("query posts the body to the named read model", async () => {
  let seen: { url: string; init?: RequestInit } | undefined
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    seen = { url, init }
    return new Response(JSON.stringify({ rows: [{ a: 1 }], limit: 10, offset: 0 }))
  }) as unknown as typeof fetch
  const result = await foldbase.query(config, "tasks", { limit: 10 })
  expect(seen?.url).toBe("http://fb.test/v1/query/tasks")
  expect(seen?.init?.method).toBe("POST")
  expect(result.rows).toEqual([{ a: 1 }])
})

test("non-2xx becomes FoldbaseError with status", async () => {
  globalThis.fetch = (async () => new Response("denied", { status: 403 })) as unknown as typeof fetch
  const error = await foldbase.health(config).catch((e) => e)
  expect(error).toBeInstanceOf(FoldbaseError)
  expect(error.status).toBe(403)
})
