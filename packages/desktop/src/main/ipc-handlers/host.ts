import { Effect } from "effect"
import { HostRpcs } from "../../shared/ipc-rpc"
import { hostFetchText } from "../host/fetch"

export const hostHandlers = HostRpcs.toLayer(
  Effect.gen(function* () {
    return HostRpcs.of({
      HostFetchText: ({ url }) => Effect.promise(() => hostFetchText(url)),
    })
  }),
)
