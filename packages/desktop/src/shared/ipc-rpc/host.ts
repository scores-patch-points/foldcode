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

export const HostRpcs = RpcGroup.make(
  HostFetchText,
  HostTranscribeAvailable,
  HostTranscribeStart,
  HostTranscribeStatus,
  HostTranscribeCancel,
)
