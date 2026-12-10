import { BrowserWindow } from "electron"
import { Effect } from "effect"
import { HostRpcs } from "../../shared/ipc-rpc"
import { HostBrowserEvent } from "../../shared/ipc-rpc/events"
import { createBrowsers } from "../host/browser"
import { hostFetchText } from "../host/fetch"
import { emitIpcEvent } from "../ipc-events"
import { IpcPortHandoff } from "../ipc-transport"
import { sender } from "./context"
import { createTranscriber, findTools } from "../host/transcribe"

export const hostHandlers = HostRpcs.toLayer(
  Effect.gen(function* () {
    const handoff = yield* IpcPortHandoff

    // What happens to a page reaches the window that owns it as it happens: the browser screen is in that window.
    const browsers = createBrowsers({
      emit: (window, event) => emitIpcEvent(window.webContents, new HostBrowserEvent({ body: JSON.stringify(event) })),
    })

    const win = (context: Parameters<typeof sender>[1]) => BrowserWindow.fromWebContents(sender(handoff, context))
    // One transcriber for the app: it works on one recording at a time so the machine stays usable.
    const transcriber = createTranscriber({ find: () => findTools({ env: process.env }) })

    return HostRpcs.of({
      HostBrowserOpen: (tab, context) =>
        Effect.sync(() => browsers.open(win(context), { id: tab.id, url: tab.url, isPrivate: tab.private })),
      HostBrowserClose: ({ id }, context) => Effect.promise(() => browsers.close(win(context), id)),
      HostBrowserShow: ({ id }, context) => Effect.sync(() => browsers.show(win(context), id)),
      HostBrowserBounds: (bounds, context) => Effect.sync(() => browsers.bounds(win(context), bounds)),
      HostBrowserNavigate: ({ id, url }, context) => Effect.sync(() => browsers.navigate(win(context), id, url)),
      HostBrowserAction: ({ id, action }, context) => Effect.sync(() => browsers.action(win(context), id, action)),
      HostBrowserFind: ({ id, text, forward, next }, context) =>
        Effect.sync(() => browsers.find(win(context), id, text, forward, next)),
      HostBrowserZoom: ({ id, factor }, context) => Effect.sync(() => browsers.zoom(win(context), id, factor)),
      HostBrowserAnswer: ({ request, allow }) => Effect.sync(() => browsers.answer(request, allow)),
      HostBrowserDownload: ({ id, action }) => Effect.sync(() => browsers.download(id, action)),
      HostBrowserClear: ({ cookies, cache }) => Effect.promise(() => browsers.clear(cookies, cache)),
      HostBrowserConfigure: ({ keep }, context) => Effect.sync(() => browsers.configure(win(context), keep)),
      HostBrowserDispose: (_args, context) => Effect.promise(() => browsers.dispose(win(context))),
      HostFetchText: ({ url }) => Effect.promise(() => hostFetchText(url)),
      HostTranscribeAvailable: () => Effect.sync(transcriber.available),
      HostTranscribeStart: ({ bytes, lang }) => Effect.sync(() => transcriber.start(bytes, lang)),
      HostTranscribeStatus: ({ job }) => Effect.sync(() => transcriber.status(job)),
      HostTranscribeCancel: ({ job }) => Effect.sync(() => transcriber.cancel(job)),
    })
  }),
)
