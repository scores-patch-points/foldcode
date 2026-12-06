import { Effect } from "effect"
import { HostRpcs } from "../../shared/ipc-rpc"
import { hostFetchText } from "../host/fetch"
import { createTranscriber, findTools } from "../host/transcribe"

export const hostHandlers = HostRpcs.toLayer(
  Effect.gen(function* () {
    // One transcriber for the app: it works on one recording at a time so the machine stays usable.
    const transcriber = createTranscriber({ find: () => findTools({ env: process.env }) })

    return HostRpcs.of({
      HostFetchText: ({ url }) => Effect.promise(() => hostFetchText(url)),
      HostTranscribeAvailable: () => Effect.sync(transcriber.available),
      HostTranscribeStart: ({ bytes, lang }) => Effect.sync(() => transcriber.start(bytes, lang)),
      HostTranscribeStatus: ({ job }) => Effect.sync(() => transcriber.status(job)),
      HostTranscribeCancel: ({ job }) => Effect.sync(() => transcriber.cancel(job)),
    })
  }),
)
