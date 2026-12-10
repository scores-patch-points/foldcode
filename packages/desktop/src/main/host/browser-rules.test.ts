import { expect, test } from "bun:test"

import { isProgram, isWebUrl, originOf, permissionName, shortcutOf, uniquePath } from "./browser-rules"

const key = (name: string, extra: Partial<Parameters<typeof shortcutOf>[0]> = {}) => ({
  type: "keyDown",
  key: name,
  control: false,
  meta: false,
  alt: false,
  shift: false,
  ...extra,
})

test("only web pages are ever loaded, and not one with a sign-in in its address", () => {
  expect(isWebUrl("https://example.com/a?b=1")).toBe(true)
  expect(isWebUrl("http://localhost:3000/")).toBe(true)

  for (const bad of [
    "",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,hi",
    "chrome://gpu",
    "ftp://x.test/",
    "blob:https://x.test/1",
    "view-source:https://x.test/",
    "https://user:pw@example.com/",
    "not a url",
  ])
    expect(isWebUrl(bad)).toBe(false)
})

test("a permission is kept under the origin of the page, and only a web page has one", () => {
  expect(originOf("https://example.com:8443/a/b?c")).toBe("https://example.com:8443")
  expect(originOf("file:///x")).toBe("")
})

test("a page may ask about the permissions the screen knows; anything else is refused", () => {
  for (const name of ["media", "geolocation", "notifications", "clipboard-read", "display-capture", "pointerLock", "midi", "fullscreen"])
    expect(permissionName(name)).toBe(name)

  for (const name of ["openExternal", "usb", "serial", "hid", "unknown"]) expect(permissionName(name)).toBeUndefined()
})

test("a download never replaces a file, and a name is only a name", () => {
  const taken = new Set(["/d/a.zip", "/d/a (1).zip", "/d/Makefile"])
  const exists = (file: string) => taken.has(file)
  expect(uniquePath("/d", "b.zip", exists)).toBe("/d/b.zip")
  expect(uniquePath("/d", "a.zip", exists)).toBe("/d/a (2).zip")
  expect(uniquePath("/d", "Makefile", exists)).toBe("/d/Makefile (1)")
  expect(uniquePath("/d", "../../etc/passwd", exists)).toBe("/d/passwd")
  expect(uniquePath("/d", "", exists)).toBe("/d/download")
})

test("a downloaded program is shown in its folder, not run", () => {
  for (const file of ["/d/Setup.exe", "/d/a.app", "/d/run.sh", "/d/x.COMMAND", "/d/p.pkg", "/d/i.dmg"]) expect(isProgram(file)).toBe(true)

  for (const file of ["/d/a.pdf", "/d/b.zip", "/d/c.png", "/d/notes"]) expect(isProgram(file)).toBe(false)
})

test("the keys that mean a browser command mean it only with the platform's modifier, and not as a page's own keys", () => {
  expect(shortcutOf(key("t", { meta: true }), true)).toEqual({ name: "newtab", arg: undefined })
  expect(shortcutOf(key("T", { meta: true, shift: true }), true)).toEqual({ name: "reopen", arg: undefined })
  expect(shortcutOf(key("n", { control: true, shift: true }), false)).toEqual({ name: "newprivate", arg: undefined })
  expect(shortcutOf(key("n", { control: true }), false)).toBeUndefined()
  expect(shortcutOf(key("l", { control: true }), false)).toEqual({ name: "address", arg: undefined })
  expect(shortcutOf(key("3", { meta: true }), true)).toEqual({ name: "select", arg: 3 })
  expect(shortcutOf(key("Tab", { control: true, shift: true }), false)).toEqual({ name: "prev", arg: undefined })
  expect(shortcutOf(key("y", { control: true }), false)).toEqual({ name: "panel", arg: "history" })
  expect(shortcutOf(key("-", { meta: true }), true)).toEqual({ name: "zoom-out", arg: undefined })
  // the wrong modifier for the platform, a bare key, an alt chord and a key release are the page's
  expect(shortcutOf(key("t", { control: true }), true)).toBeUndefined()
  expect(shortcutOf(key("t"), false)).toBeUndefined()
  expect(shortcutOf(key("t", { control: true, alt: true }), false)).toBeUndefined()
  expect(shortcutOf(key("t", { control: true, type: "keyUp" }), false)).toBeUndefined()
})
