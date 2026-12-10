import { createSimpleContext } from "@opencode/ui/context"
import type { AsyncStorage, SyncStorage } from "@solid-primitives/storage"
import type { Accessor } from "solid-js"
import type { DesktopMenuAction } from "@/shell/commands/desktop-menu"
import type { DraftStore } from "@/runtime/persistence/drafts"
import type { Bridge } from "@opencode/gui-extensions/sdk/bridge"

type PickerPaths = string | string[] | null

type OpenDirectoryPickerOptions = { title?: string; multiple?: boolean }

type OpenAttachmentPickerOptions = {
  title?: string
  multiple?: boolean
  accept?: string[]
  extensions?: string[]
  defaultPath?: string
}

type SaveFilePickerOptions = { title?: string; defaultPath?: string }

type PlatformName = "web" | "desktop"

type DesktopOS = "macos" | "windows" | "linux"

export type FatalRendererErrorLog = {
  error: string
  url: string
  version?: string
  platform: PlatformName
  os?: DesktopOS
}

/** What the host says about a page that changed; each field is present only when it changed. */
export type HostBrowserPatch = {
  readonly url?: string
  readonly title?: string
  readonly loading?: boolean
  readonly error?: string | null
  readonly canBack?: boolean
  readonly canForward?: boolean
  readonly icon?: string | null
  readonly audible?: boolean
  readonly muted?: boolean
  readonly zoom?: number
}

export type HostBrowserDownload = {
  readonly id: string
  readonly name: string
  readonly url: string
  readonly received: number
  readonly total: number
  readonly state: "progress" | "done" | "failed" | "cancelled"
}

/** What happens in the browser, as it happens: the screen (app/browser-ui.mjs) reads these. */
export type HostBrowserEvent =
  | { readonly t: "tab"; readonly id: string; readonly patch: HostBrowserPatch }
  | { readonly t: "open"; readonly url: string; readonly background: boolean }
  | { readonly t: "closed"; readonly id: string }
  | { readonly t: "permission"; readonly id: string; readonly origin: string; readonly permission: string; readonly request: string }
  | { readonly t: "download"; readonly item: HostBrowserDownload }
  | { readonly t: "found"; readonly id: string; readonly active: number; readonly matches: number }
  | { readonly t: "command"; readonly name: string; readonly arg?: number | string }

/** A host for the Foldbase app's browser screen (app/browser-core.mjs, "the host contract"): events come back as they happen through `subscribe`. */
export type HostBrowser = {
  readonly features: readonly string[]
  readonly surface: true
  readonly about: readonly string[]
  open(tab: { id: string; url: string; private: boolean }): Promise<void>
  close(id: string): Promise<void>
  show(id: string | null): Promise<void>
  bounds(bounds: { x: number; y: number; width: number; height: number; visible: boolean }): Promise<void>
  navigate(id: string, url: string): Promise<void>
  action(
    id: string,
    action: "back" | "forward" | "reload" | "hardReload" | "stop" | "mute" | "unmute",
  ): Promise<void>
  find(id: string, text: string, options: { forward: boolean; next?: boolean }): Promise<void>
  findStop(id: string): Promise<void>
  zoom(id: string, direction: "in" | "out" | "reset", factor: number): Promise<void>
  print(id: string): Promise<void>
  answer(request: string, allow: boolean): Promise<void>
  download(id: string, action: "cancel" | "open" | "show"): Promise<void>
  clear(what: { cookies: boolean; cache: boolean }): Promise<void>
  configure(settings: { keep: boolean }): Promise<void>
  subscribe(listener: (event: HostBrowserEvent) => void): () => void
  /** The screen that showed these pages is gone: close them all. */
  dispose(): Promise<void>
}

type PlatformBase = {
  /** App version */
  version?: string

  /** Open a web or mail URL in the default system application */
  openExternal(url: string): void

  /** Open an authentication page, reporting whether the browser could be launched. */
  openBrowser?(url: string): Promise<boolean>

  /** Open a local path in a local app (desktop only) */
  openPath?(path: string, app?: string): Promise<void>

  /** Open a local file URL in its default app (desktop only) */
  openLocalFile?(url: string): void

  /** Reveal a local path in the system file manager; false when the path does not exist (desktop only) */
  revealPath?(path: string): Promise<boolean>

  /** Restart the app  */
  restart(): Promise<void>

  /** Send a system notification */
  notify(title: string, description?: string, onClick?: () => void): Promise<void>

  /** Open a native attachment picker and read selected files sequentially (desktop only) */
  openAttachmentPickerDialog?<Value>(
    opts: OpenAttachmentPickerOptions,
    onFile: (file: File) => Promise<Value>,
  ): Promise<void>

  /** Resolve the native source path for a desktop File. */
  getPathForFile?(file: File): string

  /** Observe native drag cancellation that does not reach the renderer event loop. */
  onDragCancel?(callback: () => void): () => void

  /** Open a native save file dialog and write content to the selected path (desktop only) */
  saveFile?(opts: SaveFilePickerOptions, content: string): Promise<boolean>

  /** Storage mechanism, defaults to localStorage */
  storage?: (name?: string) => SyncStorage | AsyncStorage

  /** Prompt drafts, history, and their blobs. */
  draftStore?: DraftStore

  /** Fetch override */
  fetch?: typeof fetch

  /**
   * Read a web address for the embedded Foldbase app, which as a page may not (desktop only). One GET, text back; status 0
   * means no answer and the body says why.
   */
  hostFetchText?(url: string): Promise<{ status: number; contentType: string; body: string }>

  /**
   * Speech to text done by the desktop app for the embedded Foldbase app (desktop only). start returns a job at once; status is cheap
   * to poll and hands the result over once, when state is "done"; cancel stops it.
   */
  hostTranscribe?: {
    available(): Promise<{ available: boolean; missing: string[] }>
    start(bytes: Uint8Array<ArrayBuffer>, lang: string): Promise<{ job?: string; reason?: string }>
    status(job: string): Promise<{
      state: "queued" | "running" | "done" | "failed" | "cancelled"
      progress: number
      reason?: string
      whisper?: string
      model?: string
      wav?: Uint8Array
    }>
    cancel(job: string): Promise<void>
  }

  /**
   * The browser the Foldbase app shows (desktop only): the Foldbase app's own screen (app/browser-ui.mjs) asks this host for pages, one native Chromium view
   * per tab, laid over the box the screen leaves for it. The contract is documented where the screen is, in app/browser-core.mjs.
   */
  hostBrowser?: HostBrowser

  /** Webview zoom level (desktop only) */
  webviewZoom?: Accessor<number>

  /** Whether the native desktop window is fullscreen */
  windowFullscreen?: Accessor<boolean>

  /** Get whether native pinch/Ctrl-scroll zoom gestures are enabled (desktop only) */
  getPinchZoomEnabled?(): Promise<boolean> | boolean

  /** Allow native pinch/Ctrl-scroll zoom gestures (desktop only) */
  setPinchZoomEnabled?(enabled: boolean): Promise<void> | void

  /** Run a desktop-only menu action from the app chrome */
  runDesktopMenuAction?(action: DesktopMenuAction): Promise<void> | void

  /** Check if an editor app exists (desktop only) */
  checkAppExists?(appName: string): Promise<boolean>

  /** Read image from clipboard (desktop only) */
  readClipboardImage?(): Promise<File | null>

  /** Write text to the native clipboard (desktop only) */
  writeClipboardText?(text: string): Promise<void>

  /** Export collected diagnostic logs (desktop only) */
  exportDebugLogs?(): Promise<string>

  /** Force focus styles on interactive elements through desktop devtools (desktop only) */
  setForceFocus?(enabled: boolean): Promise<void>

  /** Record a fatal renderer error in platform logs (desktop only) */
  recordFatalRendererError?(error: FatalRendererErrorLog): Promise<void>

  /** GUI extension bridge to the main-process extension host (desktop only). */
  extensions?: Bridge
}

export type Platform = PlatformBase &
  (
    | { platform: "web"; os?: never; windowID?: never }
    | {
        platform: "desktop"
        os?: DesktopOS
        /** Stable platform window identity for window-scoped persistence */
        windowID: string
        openDirectoryPickerDialog(opts?: OpenDirectoryPickerOptions): Promise<PickerPaths>
      }
  )

export const { use: usePlatform, provider: PlatformProvider } = createSimpleContext({
  name: "Platform",
  init: (props: { value: Platform }) => {
    return props.value
  },
})
