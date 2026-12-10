import type { HostBrowser } from "@opencode/app/desktop"
import type { ElectronAPI } from "../api-types"

// What the browser screen in the Foldbase app (app/browser-ui.mjs) is given to show pages with: the desktop's Chromium, one view per tab. Each call is a
// message to the main process (main/host/browser.ts); what happens to a page comes back as events through `subscribe`.
export function createDesktopBrowser(api: ElectronAPI): HostBrowser {
  // Chromium's version as it says so itself: this is the engine, not a promise of anything else about it.
  const chromium = navigator.userAgent.split("Chrome/")[1]?.split(" ")[0]

  return {
    features: ["tabs", "private", "find", "zoom", "downloads", "permissions", "print", "bookmarks", "clear", "send"],
    surface: true,
    about: [
      `Pages are drawn by Chromium${chromium ? ` ${chromium}` : ""}, the engine this app is built on: one sandboxed view for each tab.`,
      "Camera, microphone, location, notifications and the like are asked for, site by site, and refused when you say no. Nothing else a page might reach for (USB, serial, HID) is offered to it.",
      "Private tabs keep nothing: their cookies and storage live in memory and are cleared when the tab closes. Chromium's own background services (component updates, sync, pings) are switched off in this app.",
      "Not done here: blocking third-party cookies. GrapheneOS's Vanadium is an Android-only build, so its memory-safety hardening is not part of this: this is Chromium as Electron ships it, with the choices above.",
    ],
    open: (tab) => api.hostBrowserOpen(tab),
    close: (id) => api.hostBrowserClose(id),
    show: (id) => api.hostBrowserShow(id ?? ""),
    bounds: (bounds) => api.hostBrowserBounds(bounds),
    navigate: (id, url) => api.hostBrowserNavigate(id, url),
    action: (id, action) => api.hostBrowserAction(id, action),
    find: (id, text, options) => api.hostBrowserFind(id, text, options.forward, options.next ?? false),
    findStop: (id) => api.hostBrowserAction(id, "findStop"),
    zoom: (id, _direction, factor) => api.hostBrowserZoom(id, factor),
    print: (id) => api.hostBrowserAction(id, "print"),
    answer: (request, allow) => api.hostBrowserAnswer(request, allow),
    download: (id, action) => api.hostBrowserDownload(id, action),
    clear: (what) => api.hostBrowserClear(what.cookies, what.cache),
    configure: (settings) => api.hostBrowserConfigure(settings.keep),
    subscribe: (listener) => api.onHostBrowserEvent(listener),
    dispose: () => api.hostBrowserDispose(),
  }
}
