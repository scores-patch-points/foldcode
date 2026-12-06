import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

// Things the embedded Foldbase app asks the desktop app to do for it. status 0 means "no answer": body then says why.
export const HostFetchText = Rpc.make("HostFetchText", {
  payload: { url: Schema.String },
  success: Schema.Struct({ status: Schema.Number, contentType: Schema.String, body: Schema.String }),
})

export const HostRpcs = RpcGroup.make(HostFetchText)
