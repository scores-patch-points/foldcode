import { app, BrowserWindow, clipboard, Menu, session, shell, WebContentsView } from "electron"
import type { MenuItemConstructorOptions, Session } from "electron"
import path from "node:path"
import type { HostBrowserDownload, HostBrowserEvent, HostBrowserPatch } from "@opencode/app/desktop"
import { isProgram, isWebUrl, originOf, permissionName, shortcutOf, uniquePath } from "./browser-rules"

// The browser inside Foldbase, the desktop half. The screen, the tab list and the rules for what typed text means are the Foldbase app's own files
// (app/browser-ui.mjs and app/browser-core.mjs, copied in by `bun run foldbase:app`); this file is the host they ask for pages: one native Chromium view
// per tab, laid over the box the screen leaves for it. Everything a page does that the screen should know is pushed as an event, never polled.
//
// What a tab keeps: a normal tab shares the persistent profile (cookies, storage, cache), unless the person turned "keep history and sign-ins" off,
// in which case the profile lives in memory; a private tab has a profile of its own, in memory, cleared when it closes. Nothing is granted to a page:
// every permission it asks for goes to the screen, which answers from what the person chose for that site or asks them.

export type Bounds = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

export type BrowserEvent = HostBrowserEvent

export type PageAction = "back" | "forward" | "reload" | "hardReload" | "stop" | "mute" | "unmute" | "print" | "findStop"

// How a download ended, as the screen says it.
const OUTCOME = { completed: "done", cancelled: "cancelled", interrupted: "failed" } as const satisfies Record<string, HostBrowserDownload["state"]>

const PERSISTENT = "persist:foldbase-browser"

const MEMORY = "foldbase-browser"

type Tab = { readonly id: string; readonly view: WebContentsView; readonly isPrivate: boolean; readonly partition: string }

type Frame = {
  readonly window: BrowserWindow
  readonly tabs: Map<string, Tab>
  box: Bounds & { visible: boolean }
  shown: string
  keep: boolean
}

export function createBrowsers(options: {
  readonly emit: (window: BrowserWindow, event: BrowserEvent) => void
  readonly downloads?: () => string
}) {
  const frames = new Map<number, Frame>()
  const owners = new Map<number, { readonly frame: Frame; readonly tab: Tab }>()
  const prepared = new WeakSet<Session>()
  const pending = new Map<string, { readonly answer: (allow: boolean) => void; readonly tab: Tab }>()
  const files = new Map<string, { readonly item: Electron.DownloadItem; readonly file: string }>()
  let requests = 0
  let downloads = 0

  const frameOf = (window: BrowserWindow | null | undefined) => {
    if (!window || window.isDestroyed()) return undefined
    const existing = frames.get(window.id)

    if (existing) return existing
    const frame: Frame = { window, tabs: new Map(), box: { x: 0, y: 0, width: 0, height: 0, visible: false }, shown: "", keep: true }
    frames.set(window.id, frame)
    window.once("closed", () => frames.delete(window.id))

    return frame
  }

  const layout = (frame: Frame) => {
    const box = frame.box
    const room = box.visible && box.width > 0 && box.height > 0
    frame.tabs.forEach((tab) => {
      tab.view.setBounds({ x: Math.round(box.x), y: Math.round(box.y), width: Math.max(0, Math.round(box.width)), height: Math.max(0, Math.round(box.height)) })
      tab.view.setVisible(room && tab.id === frame.shown)
    })
  }

  const prepare = (part: Session) => {
    if (prepared.has(part)) return
    prepared.add(part)
    // A page that says it is "Electron" or this app gets the pages built for something that is not a browser; it is Chromium, so it says so.
    const agent = part.getUserAgent().split(" ").filter((token) => !token.startsWith("Electron/") && !token.startsWith(`${app.getName()}/`))
    part.setUserAgent(agent.join(" "))

    part.setPermissionRequestHandler((contents, permission, callback, details) => {
      const owner = owners.get(contents.id)

      if (!owner || !permissionName(permission)) return callback(false)
      const request = `p${++requests}`
      pending.set(request, { answer: callback, tab: owner.tab })
      options.emit(owner.frame.window, {
        t: "permission",
        id: owner.tab.id,
        origin: originOf(details.requestingUrl || contents.getURL()),
        permission,
        request,
      })
    })
    // Quiet questions a page can ask without prompting (can I go full screen, may I write to the clipboard): the rest is "no" until asked properly.
    part.setPermissionCheckHandler((_contents, permission) => permission === "fullscreen" || permission === "clipboard-sanitized-write")
    part.setDevicePermissionHandler(() => false)

    part.on("will-download", (_event, item, contents) => {
      const owner = owners.get(contents.id)
      const id = `d${++downloads}`
      const file = uniquePath((options.downloads ?? (() => app.getPath("downloads")))(), item.getFilename())
      item.setSavePath(file)
      files.set(id, { item, file })
      let last = 0

      const report = (state: HostBrowserDownload["state"]) => {
        if (!owner) return
        options.emit(owner.frame.window, {
          t: "download",
          item: { id, name: path.basename(file), url: item.getURL(), received: item.getReceivedBytes(), total: Math.max(0, item.getTotalBytes()), state },
        })
      }

      report("progress")
      item.on("updated", (_updated, state) => {
        const now = Date.now()

        if (state !== "interrupted" && now - last < 250) return
        last = now
        report(state === "interrupted" ? "failed" : "progress")
      })
      item.once("done", (_done, state) => report(OUTCOME[state]))
    })
  }

  const open = (window: BrowserWindow | null, input: { id: string; url: string; isPrivate: boolean }) => {
    const frame = frameOf(window)

    if (!frame || frame.tabs.has(input.id)) return
    const partition = input.isPrivate ? `foldbase-private-${frame.window.id}-${input.id}` : frame.keep ? PERSISTENT : MEMORY
    const part = session.fromPartition(partition)
    prepare(part)

    const view = new WebContentsView({
      webPreferences: {
        session: part,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        safeDialogs: true,
        enableWebSQL: false,
        autoplayPolicy: "document-user-activation-required",
      },
    })

    const tab: Tab = { id: input.id, view, isPrivate: input.isPrivate, partition }
    const contents = view.webContents
    frame.tabs.set(tab.id, tab)
    owners.set(contents.id, { frame, tab })
    // A page learns the address of nobody on this computer's network through a call: only the public one is offered.
    contents.setWebRTCIPHandlingPolicy("default_public_interface_only")

    const patch = (values: HostBrowserPatch) => options.emit(frame.window, { t: "tab", id: tab.id, patch: values })

    const position = () => ({
      url: contents.getURL(),
      title: contents.getTitle(),
      canBack: contents.navigationHistory.canGoBack(),
      canForward: contents.navigationHistory.canGoForward(),
    })

    const load = (url: string) => {
      if (isWebUrl(url)) void contents.loadURL(url).catch(() => {})
    }

    // A page that asks for a new window gets a new tab in the screen, and only a web address is ever followed.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (isWebUrl(url)) options.emit(frame.window, { t: "open", url, background: disposition === "background-tab" })

      return { action: "deny" }
    })
    contents.on("will-navigate", (event, url) => {
      if (!isWebUrl(url)) event.preventDefault()
    })
    contents.on("will-redirect", (event, url) => {
      if (!isWebUrl(url)) event.preventDefault()
    })
    contents.on("did-start-loading", () => patch({ loading: true, error: null }))
    contents.on("did-stop-loading", () => patch({ loading: false, ...position() }))
    contents.on("did-navigate", () => patch(position()))
    contents.on("did-navigate-in-page", () => patch(position()))
    contents.on("page-title-updated", (_event, title) => patch({ title }))
    contents.on("page-favicon-updated", (_event, icons) =>
      patch({ icon: icons.find((icon) => icon.startsWith("https:") || icon.startsWith("data:image/")) ?? null }),
    )
    contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) patch({ loading: false, error: description })
    })
    contents.on("render-process-gone", () => patch({ loading: false, error: "The page stopped working" }))
    contents.on("audio-state-changed", (event) => patch({ audible: event.audible }))
    contents.on("found-in-page", (_event, result) => options.emit(frame.window, { t: "found", id: tab.id, active: result.activeMatchOrdinal, matches: result.matches }))
    contents.on("before-input-event", (event, input) => {
      const found = shortcutOf(input, process.platform === "darwin")

      if (!found) return
      event.preventDefault()
      frame.window.webContents.focus() // the address box is in the screen, so it has to have the keyboard
      options.emit(
        frame.window,
        found.arg === undefined ? { t: "command", name: found.name } : { t: "command", name: found.name, arg: found.arg },
      )
    })
    contents.on("context-menu", (_event, params) => {
      const items: MenuItemConstructorOptions[] = []

      if (isWebUrl(params.linkURL)) {
        items.push(
          { label: "Open link in new tab", click: () => options.emit(frame.window, { t: "open", url: params.linkURL, background: false }) },
          { label: "Copy link address", click: () => clipboard.writeText(params.linkURL) },
          { type: "separator" },
        )
      }

      if (params.mediaType === "image" && isWebUrl(params.srcURL)) {
        items.push({ label: "Save image", click: () => contents.downloadURL(params.srcURL) }, { label: "Copy image address", click: () => clipboard.writeText(params.srcURL) }, { type: "separator" })
      }

      if (params.isEditable) items.push({ role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" })
      else if (params.selectionText) items.push({ role: "copy" })

      if (items.length) items.push({ type: "separator" })
      items.push(
        { label: "Back", enabled: contents.navigationHistory.canGoBack(), click: () => contents.navigationHistory.goBack() },
        { label: "Forward", enabled: contents.navigationHistory.canGoForward(), click: () => contents.navigationHistory.goForward() },
        { label: "Reload", click: () => contents.reload() },
      )
      Menu.buildFromTemplate(items).popup({ window: frame.window })
    })

    frame.window.contentView.addChildView(view)
    view.setVisible(false)
    layout(frame)
    load(input.url)
  }

  const close = async (window: BrowserWindow | null, id: string) => {
    const frame = frameOf(window)
    const tab = frame?.tabs.get(id)

    if (!frame || !tab) return
    frame.tabs.delete(id)
    const contents = tab.view.webContents
    owners.delete(contents.id)
    // A page that was waiting to be answered is told no, not left waiting for a tab that is gone.
    pending.forEach((entry, request) => {
      if (entry.tab !== tab) return
      pending.delete(request)
      entry.answer(false)
    })

    if (!frame.window.isDestroyed()) frame.window.contentView.removeChildView(tab.view)
    const part = contents.session
    contents.close()

    if (!tab.isPrivate) return
    await part.clearStorageData().catch(() => {})
    await part.clearCache().catch(() => {})
  }

  const tabOf = (window: BrowserWindow | null, id: string) => frameOf(window)?.tabs.get(id)

  return {
    open,
    close,
    show(window: BrowserWindow | null, id: string) {
      const frame = frameOf(window)

      if (!frame) return
      frame.shown = id
      layout(frame)
    },
    bounds(window: BrowserWindow | null, box: Bounds & { visible: boolean }) {
      const frame = frameOf(window)

      if (!frame) return
      frame.box = box
      layout(frame)
    },
    navigate(window: BrowserWindow | null, id: string, url: string) {
      const contents = tabOf(window, id)?.view.webContents

      if (contents && isWebUrl(url)) void contents.loadURL(url).catch(() => {})
    },
    action(window: BrowserWindow | null, id: string, action: PageAction) {
      const frame = frameOf(window)
      const contents = frame?.tabs.get(id)?.view.webContents

      if (!frame || !contents) return

      if (action === "back" && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
      else if (action === "forward" && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
      else if (action === "reload") contents.reload()
      else if (action === "hardReload") contents.reloadIgnoringCache()
      else if (action === "stop") contents.stop()
      else if (action === "mute" || action === "unmute") {
        contents.setAudioMuted(action === "mute")
        options.emit(frame.window, { t: "tab", id, patch: { muted: action === "mute" } })
      } else if (action === "print") contents.print()
      else if (action === "findStop") contents.stopFindInPage("clearSelection")
    },
    find(window: BrowserWindow | null, id: string, text: string, forward: boolean, next: boolean) {
      const contents = tabOf(window, id)?.view.webContents

      if (!contents || !text) return
      // Electron's `findNext` means "begin a new search": true for the first request for this text, false for stepping to the next or previous match.
      contents.findInPage(text, { forward, findNext: !next })
    },
    zoom(window: BrowserWindow | null, id: string, factor: number) {
      const contents = tabOf(window, id)?.view.webContents
      const frame = frameOf(window)

      if (!contents || !frame) return
      const clamped = Math.min(5, Math.max(0.25, factor))
      contents.setZoomFactor(clamped)
      options.emit(frame.window, { t: "tab", id, patch: { zoom: clamped } })
    },
    answer(request: string, allow: boolean) {
      const entry = pending.get(request)

      if (!entry) return
      pending.delete(request)
      entry.answer(allow)
    },
    download(id: string, action: "cancel" | "open" | "show") {
      const entry = files.get(id)

      if (!entry) return

      if (action === "cancel") entry.item.cancel()
      else if (action === "show" || isProgram(entry.file)) shell.showItemInFolder(entry.file)
      else void shell.openPath(entry.file)
    },
    configure(window: BrowserWindow | null, keep: boolean) {
      const frame = frameOf(window)

      if (frame) frame.keep = keep
    },
    /** Forgets what the persistent profile kept, as far as the person chose: sign-ins and site storage, and/or the cache. */
    async clear(cookies: boolean, cache: boolean) {
      const part = session.fromPartition(PERSISTENT)

      if (cookies) await part.clearStorageData({ storages: ["cookies", "localstorage", "indexdb", "serviceworkers", "cachestorage"] }).catch(() => {})

      if (cache) await part.clearCache().catch(() => {})
    },
    /** The screen that owned these pages is gone: close them all. */
    async dispose(window: BrowserWindow | null) {
      const frame = frameOf(window)

      if (!frame) return
      await Promise.all([...frame.tabs.keys()].map((id) => close(window, id)))
    },
  }
}

export type Browsers = ReturnType<typeof createBrowsers>
