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

// The Browser tool: one page view per window, laid over the hole the tool's page leaves. State is polled; it is cheap.
export const HostBrowserOpen = Rpc.make("HostBrowserOpen", { payload: { input: Schema.String } })
export const HostBrowserBounds = Rpc.make("HostBrowserBounds", {
  payload: { x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number, visible: Schema.Boolean },
})
export const HostBrowserNavigate = Rpc.make("HostBrowserNavigate", {
  payload: { action: Schema.Literals(["back", "forward", "reload", "stop"]) },
})
export const HostBrowserState = Rpc.make("HostBrowserState", {
  success: Schema.Struct({
    open: Schema.Boolean,
    url: Schema.String,
    title: Schema.String,
    loading: Schema.Boolean,
    canBack: Schema.Boolean,
    canForward: Schema.Boolean,
    error: Schema.optionalKey(Schema.String),
  }),
})
export const HostBrowserClose = Rpc.make("HostBrowserClose")

export const HostRpcs = RpcGroup.make(
  HostBrowserOpen,
  HostBrowserBounds,
  HostBrowserNavigate,
  HostBrowserState,
  HostBrowserClose,
  HostFetchText,
  HostTranscribeAvailable,
  HostTranscribeStart,
  HostTranscribeStatus,
  HostTranscribeCancel,
)
