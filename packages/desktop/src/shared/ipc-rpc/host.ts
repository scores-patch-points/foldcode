import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { Transferable } from "effect/workers"

// Things the embedded Foldbase app asks the desktop app to do for it. status 0 means "no answer": body then says why.
export const HostFetchText = Rpc.make("HostFetchText", {
  payload: { url: Schema.String },
  success: Schema.Struct({ status: Schema.Number, contentType: Schema.String, body: Schema.String }),
})

// Speech to text. Starting returns at once with a job; the page then asks for its progress and, when done, collects the result.
export const HostTranscribeAvailable = Rpc.make("HostTranscribeAvailable", {
  success: Schema.Struct({ available: Schema.Boolean, missing: Schema.Array(Schema.String) }),
})

export const HostTranscribeStart = Rpc.make("HostTranscribeStart", {
  payload: { bytes: Transferable.Uint8Array, lang: Schema.String },
  success: Schema.Struct({ job: Schema.optionalKey(Schema.String), reason: Schema.optionalKey(Schema.String) }),
})

export const HostTranscribeStatus = Rpc.make("HostTranscribeStatus", {
  payload: { job: Schema.String },
  success: Schema.Struct({
    state: Schema.Literals(["queued", "running", "done", "failed", "cancelled"]),
    progress: Schema.Number,
    reason: Schema.optionalKey(Schema.String),
    whisper: Schema.optionalKey(Schema.String),
    model: Schema.optionalKey(Schema.String),
    wav: Schema.optionalKey(Transferable.Uint8Array),
  }),
})

export const HostTranscribeCancel = Rpc.make("HostTranscribeCancel", { payload: { job: Schema.String } })

// The browser inside Foldbase: one native page view per tab, laid over the box the Foldbase app's browser screen leaves for it (see main/host/browser.ts).
// What happens to a page comes back as HostBrowserEvent on the desktop event stream, as it happens. An empty id means "no tab".
export const HostBrowserOpen = Rpc.make("HostBrowserOpen", {
  payload: { id: Schema.String, url: Schema.String, private: Schema.Boolean },
})

export const HostBrowserClose = Rpc.make("HostBrowserClose", { payload: { id: Schema.String } })

export const HostBrowserShow = Rpc.make("HostBrowserShow", { payload: { id: Schema.String } })

export const HostBrowserBounds = Rpc.make("HostBrowserBounds", {
  payload: { x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number, visible: Schema.Boolean },
})

export const HostBrowserNavigate = Rpc.make("HostBrowserNavigate", { payload: { id: Schema.String, url: Schema.String } })

export const HostBrowserAction = Rpc.make("HostBrowserAction", {
  payload: {
    id: Schema.String,
    action: Schema.Literals(["back", "forward", "reload", "hardReload", "stop", "mute", "unmute", "print", "findStop"]),
  },
})

export const HostBrowserFind = Rpc.make("HostBrowserFind", {
  payload: { id: Schema.String, text: Schema.String, forward: Schema.Boolean, next: Schema.Boolean },
})

export const HostBrowserZoom = Rpc.make("HostBrowserZoom", { payload: { id: Schema.String, factor: Schema.Number } })

export const HostBrowserAnswer = Rpc.make("HostBrowserAnswer", { payload: { request: Schema.String, allow: Schema.Boolean } })

export const HostBrowserDownload = Rpc.make("HostBrowserDownload", {
  payload: { id: Schema.String, action: Schema.Literals(["cancel", "open", "show"]) },
})

export const HostBrowserClear = Rpc.make("HostBrowserClear", { payload: { cookies: Schema.Boolean, cache: Schema.Boolean } })

export const HostBrowserConfigure = Rpc.make("HostBrowserConfigure", { payload: { keep: Schema.Boolean } })

export const HostBrowserDispose = Rpc.make("HostBrowserDispose")

export const HostRpcs = RpcGroup.make(
  HostBrowserOpen,
  HostBrowserClose,
  HostBrowserShow,
  HostBrowserBounds,
  HostBrowserNavigate,
  HostBrowserAction,
  HostBrowserFind,
  HostBrowserZoom,
  HostBrowserAnswer,
  HostBrowserDownload,
  HostBrowserClear,
  HostBrowserConfigure,
  HostBrowserDispose,
  HostFetchText,
  HostTranscribeAvailable,
  HostTranscribeStart,
  HostTranscribeStatus,
  HostTranscribeCancel,
)
