import { BrowserWindow } from "electron"
import { Effect } from "effect"
import { HostRpcs } from "../../shared/ipc-rpc"
import { createBrowsers, normalizeUrl } from "../host/browser"
import { hostFetchText } from "../host/fetch"
import { IpcPortHandoff } from "../ipc-transport"
import { sender } from "./context"
import { createTranscriber, findTools } from "../host/transcribe"

export const hostHandlers = HostRpcs.toLayer(
  Effect.gen(function* () {
    const handoff = yield* IpcPortHandoff
    const browsers = createBrowsers()
    const win = (context: Parameters<typeof sender>[1]) => BrowserWindow.fromWebContents(sender(handoff, context))
    // One transcriber for the app: it works on one recording at a time so the machine stays usable.
    const transcriber = createTranscriber({ find: () => findTools({ env: process.env }) })

    return HostRpcs.of({
      HostBrowserOpen: ({ input }, context) =>
        Effect.sync(() => {
          const url = normalizeUrl(input)
          const window = win(context)
          if (url && window) browsers.open(window, url)
        }),
      HostBrowserBounds: (bounds, context) => Effect.sync(() => browsers.bounds(win(context), bounds)),
      HostBrowserNavigate: ({ action }, context) => Effect.sync(() => browsers.navigate(win(context), action)),
      HostBrowserState: (_args, context) =>
        Effect.sync(() => {
          const state = browsers.state(win(context))
          return state
            ? { open: true, ...state }
            : { open: false, url: "", title: "", loading: false, canBack: false, canForward: false }
        }),
      HostBrowserClose: (_args, context) => Effect.promise(() => browsers.close(win(context))),
      HostFetchText: ({ url }) => Effect.promise(() => hostFetchText(url)),
      HostTranscribeAvailable: () => Effect.sync(transcriber.available),
      HostTranscribeStart: ({ bytes, lang }) => Effect.sync(() => transcriber.start(bytes, lang)),
      HostTranscribeStatus: ({ job }) => Effect.sync(() => transcriber.status(job)),
      HostTranscribeCancel: ({ job }) => Effect.sync(() => transcriber.cancel(job)),
    })
  }),
)
