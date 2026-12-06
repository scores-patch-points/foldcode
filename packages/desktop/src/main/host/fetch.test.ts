import { describe, expect, test } from "bun:test"
import { hostFetchText } from "./fetch"

const answer = (body: string, init?: ResponseInit) => (async () => new Response(body, init)) as unknown as typeof fetch

describe("host fetch", () => {
  const refused: [string, string][] = [
    ["not a web address", "nope"],
    ["a file address", "file:///etc/passwd"],
    ["a data address", "data:text/plain,hello"],
    ["a name and password in the address", "https://user:pass@example.com/cal.ics"],
  ]

  test.each(refused)("refuses %s without making a request", async (_name, address) => {
    const sent: unknown[] = []
    const result = await hostFetchText(
      address,
      (async (...args: unknown[]) => (sent.push(args), new Response("x"))) as unknown as typeof fetch,
    )

    expect(result.status).toBe(0)
    expect(sent).toEqual([])
  })

  test("returns the status, type and text of the address", async () => {
    const result = await hostFetchText(
      "https://example.com/cal.ics",
      answer("BEGIN:VCALENDAR", { status: 200, headers: { "content-type": "text/calendar" } }),
    )

    expect(result).toEqual({ status: 200, contentType: "text/calendar", body: "BEGIN:VCALENDAR" })
  })

  test("passes a non-success status through, so the page can say what the address answered", async () => {
    expect((await hostFetchText("https://example.com/cal.ics", answer("no", { status: 404 }))).status).toBe(404)
  })

  test("refuses an answer larger than 5 MB", async () => {
    const result = await hostFetchText("https://example.com/big.ics", answer("x".repeat(5 * 1024 * 1024 + 1)))

    expect(result.status).toBe(0)
    expect(result.body).toContain("5 MB")
  })

  test("turns a network failure into status 0 with its reason", async () => {
    const result = await hostFetchText("https://example.com/cal.ics", (async () => {
      throw new Error("ECONNREFUSED")
    }) as unknown as typeof fetch)

    expect(result).toMatchObject({ status: 0, body: "ECONNREFUSED" })
  })
})
