import { BrowserWindow, WebContentsView, session } from "electron"

// A browser inside Foldbase. Pages are drawn by a native view laid over the window where the Browser tool's page
// leaves a hole, so they run in the app's own Chromium. The partition has no "persist:" prefix, so cookies, cache and
// storage live in memory only and are gone when the tool is closed. Nothing is granted: no permissions, no downloads.

export type BrowserState = {
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly canBack: boolean
  readonly canForward: boolean
  readonly error?: string
}

export type Bounds = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

const SEARCH = "https://duckduckgo.com/?q="

/** What was typed in the address bar, as an address to load; undefined when it cannot be one. Only web pages are loaded. */
export function normalizeUrl(input: string): string | undefined {
  const text = input.trim()
  if (!text) return undefined
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/\s]+:\d+(\/|$)/.test(text)) {
    return /^https?:\/\//i.test(text) && URL.canParse(text) ? new URL(text).href : undefined
  }
  if (!/\s/.test(text) && (/^localhost(:\d+)?(\/|$)/.test(text) || /^[^\s/]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(text)))
    return URL.canParse(`https://${text}`) ? new URL(`https://${text}`).href : undefined
  return SEARCH + encodeURIComponent(text)
}

export function createBrowsers() {
  const views = new Map<number, { view: WebContentsView; window: BrowserWindow; error?: string }>()

  const lookup = (window: BrowserWindow | null | undefined) => (window ? views.get(window.id) : undefined)

  const open = (window: BrowserWindow, url: string) => {
    const existing = lookup(window)
    if (existing) {
      void existing.view.webContents.loadURL(url).catch(() => {})
      return
    }

    const part = session.fromPartition("foldbase-browser")
    part.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    part.setPermissionCheckHandler(() => false)
    part.on("will-download", (event) => event.preventDefault())

    const view = new WebContentsView({
      webPreferences: { session: part, sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    const entry: { view: WebContentsView; window: BrowserWindow; error?: string } = { view, window }
    const contents = view.webContents

    // New windows open in the same view, and only web addresses are ever followed.
    contents.setWindowOpenHandler(({ url: target }) => {
      if (/^https?:\/\//i.test(target)) void contents.loadURL(target).catch(() => {})
      return { action: "deny" }
    })
    contents.on("will-navigate", (event, target) => {
      if (!/^https?:\/\//i.test(target)) event.preventDefault()
    })
    contents.on("did-start-loading", () => (entry.error = undefined))
    contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) entry.error = description
    })

    window.contentView.addChildView(view)
    view.setVisible(false)
    views.set(window.id, entry)
    window.once("closed", () => views.delete(window.id))
    void contents.loadURL(url).catch(() => {})
  }

  return {
    open,
    bounds(window: BrowserWindow | null, bounds: Bounds & { visible: boolean }) {
      const entry = lookup(window)
      if (!entry) return
      entry.view.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.max(0, Math.round(bounds.width)),
        height: Math.max(0, Math.round(bounds.height)),
      })
      entry.view.setVisible(bounds.visible && bounds.width > 0 && bounds.height > 0)
    },
    navigate(window: BrowserWindow | null, action: "back" | "forward" | "reload" | "stop") {
      const contents = lookup(window)?.view.webContents
      if (!contents) return
      if (action === "back" && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
      else if (action === "forward" && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
      else if (action === "reload") contents.reload()
      else if (action === "stop") contents.stop()
    },
    state(window: BrowserWindow | null): BrowserState | undefined {
      const entry = lookup(window)
      if (!entry) return undefined
      const contents = entry.view.webContents
      return {
        url: contents.getURL(),
        title: contents.getTitle(),
        loading: contents.isLoading(),
        canBack: contents.navigationHistory.canGoBack(),
        canForward: contents.navigationHistory.canGoForward(),
        ...(entry.error ? { error: entry.error } : {}),
      }
    },
    /** Closing the tool forgets everything the pages kept. */
    async close(window: BrowserWindow | null) {
      const entry = lookup(window)
      if (!entry) return
      views.delete(entry.window.id)
      if (!entry.window.isDestroyed()) entry.window.contentView.removeChildView(entry.view)
      const part = entry.view.webContents.session
      entry.view.webContents.close()
      await part.clearStorageData().catch(() => {})
      await part.clearCache().catch(() => {})
    },
  }
}
