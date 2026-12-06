import { expect, test } from "bun:test"

// browser.ts imports electron; the address rules are pure, so load them with electron stubbed.
const { normalizeUrl } = await (async () => {
  const { mock } = await import("bun:test")
  mock.module("electron", () => ({ BrowserWindow: class {}, WebContentsView: class {}, session: {} }))
  return import("./browser")
})()

test("web addresses load as they are", () => {
  expect(normalizeUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1")
  expect(normalizeUrl("http://example.com")).toBe("http://example.com/")
})

test("a bare host gets https", () => {
  expect(normalizeUrl("example.com")).toBe("https://example.com/")
  expect(normalizeUrl("docs.example.org/page#top")).toBe("https://docs.example.org/page#top")
  expect(normalizeUrl("localhost:3000")).toBe("https://localhost:3000/")
})

test("only web pages are ever loaded", () => {
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "chrome://gpu", "ftp://x.test/"])
    expect(normalizeUrl(bad)).toBeUndefined()
})

test("anything else is a search, and an empty box is nothing", () => {
  expect(normalizeUrl("how do tides work")).toBe("https://duckduckgo.com/?q=how%20do%20tides%20work")
  expect(normalizeUrl("   ")).toBeUndefined()
})
