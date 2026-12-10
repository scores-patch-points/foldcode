import { existsSync } from "node:fs"
import path from "node:path"

// The rules the desktop host applies to what a page does, kept apart from Electron so they can be read and tested on their own (browser.ts is the host that uses them).
// What typed text means in the address bar, and what the screen offers, are the Foldbase app's own (app/browser-core.mjs); this is only what the host enforces for itself.

// The permissions a page may ask about. Anything else (USB, serial, HID, opening other applications) is refused without asking.
const PERMISSIONS = new Set([
  "media",
  "geolocation",
  "notifications",
  "clipboard-read",
  "display-capture",
  "pointerLock",
  "midi",
  "fullscreen",
  "clipboard-sanitized-write",
])

// Opening a downloaded file runs it when it is a program, so these are shown in their folder instead.
const PROGRAMS = new Set([".app", ".exe", ".msi", ".bat", ".cmd", ".com", ".scr", ".sh", ".command", ".jar", ".ps1", ".vbs", ".pkg", ".dmg", ".appimage", ".desktop"])

/** Only web pages are ever loaded or followed: http or https, with no sign-in in the address. */
export function isWebUrl(url: string) {
  if (!URL.canParse(url)) return false
  const parsed = new URL(url)

  return (parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password
}

/** The origin permissions are kept under; empty for anything that is not a web page. */
export function originOf(url: string) {
  return isWebUrl(url) ? new URL(url).origin : ""
}

/** Electron's name for a permission as the screen knows it, or undefined for one that is refused. */
export function permissionName(name: string) {
  return PERMISSIONS.has(name) ? name : undefined
}

/** A file name that is only a name, in a folder, that does not replace what is there: `a.zip`, then `a (1).zip`, `a (2).zip`. */
export function uniquePath(directory: string, name: string, exists: (file: string) => boolean = existsSync) {
  const clean = path.basename(name).replaceAll("\0", "") || "download"
  const extension = path.extname(clean)
  const stem = clean.slice(0, clean.length - extension.length)

  const attempt = (n: number): string => {
    const file = path.join(directory, n === 0 ? clean : `${stem} (${n})${extension}`)

    return exists(file) ? attempt(n + 1) : file
  }

  return attempt(0)
}

/** Whether opening this file would run it. */
export function isProgram(file: string) {
  return PROGRAMS.has(path.extname(file).toLowerCase())
}

type Key = { readonly type: string; readonly key: string; readonly control: boolean; readonly meta: boolean; readonly alt: boolean; readonly shift: boolean }

/** The browser command a key press means, when the page has the focus (the screen handles the same keys when it has it). */
export function shortcutOf(input: Key, mac: boolean) {
  if (input.type !== "keyDown" || input.alt) return undefined

  if (!(mac ? input.meta : input.control)) return undefined
  const key = input.key.toLowerCase()

  if (key.length === 1 && key >= "1" && key <= "9") return { name: "select", arg: Number(key) }

  if (key === "tab") return { name: input.shift ? "prev" : "next", arg: undefined }

  const name = commandOf(key, input.shift)

  if (name) return { name, arg: undefined }

  if (key === "y") return { name: "panel", arg: "history" }

  if (key === "j") return { name: "panel", arg: "downloads" }

  return undefined
}

function commandOf(key: string, shift: boolean) {
  switch (key) {
    case "t":
      return shift ? "reopen" : "newtab"
    case "n":
      return shift ? "newprivate" : undefined
    case "r":
      return shift ? "hardreload" : "reload"
    case "w":
      return "closetab"
    case "l":
      return "address"
    case "f":
      return "find"
    case "d":
      return "bookmark"
    case "p":
      return "print"
    case "[":
      return "back"
    case "]":
      return "forward"
    case "=":
    case "+":
      return "zoom-in"
    case "-":
      return "zoom-out"
    case "0":
      return "zoom-reset"
    default:
      return undefined
  }
}
