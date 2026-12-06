import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

// status 0 means "no HTTP answer" (unreachable, rejected before sending); body then carries the reason.
const RelayResponse = Schema.Struct({ status: Schema.Number, contentType: Schema.String, body: Schema.String })

const InstanceStatus = Schema.Struct({
  available: Schema.Boolean,
  running: Schema.Boolean,
  url: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
})

export const FoldbaseRequest = Rpc.make("FoldbaseRequest", {
  payload: {
    url: Schema.String,
    method: Schema.String,
    path: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
    body: Schema.optionalKey(Schema.String),
  },
  success: RelayResponse,
})

export const FoldbaseInstanceStatus = Rpc.make("FoldbaseInstanceStatus", { success: InstanceStatus })

export const FoldbaseInstanceStart = Rpc.make("FoldbaseInstanceStart", { success: InstanceStatus })

export const FoldbaseInstanceStop = Rpc.make("FoldbaseInstanceStop", { success: InstanceStatus })

export const FoldbaseRpcs = RpcGroup.make(FoldbaseRequest, FoldbaseInstanceStatus, FoldbaseInstanceStart, FoldbaseInstanceStop)
