import { app } from "electron"
import { Effect } from "effect"
import { join } from "node:path"
import { DesktopPaths } from "../paths"
import { FoldbaseRpcs } from "../../shared/ipc-rpc"
import { resolveBinary } from "../foldbase/binary"
import { createInstance } from "../foldbase/instance"
import { relay } from "../foldbase/relay"

export const foldbaseHandlers = FoldbaseRpcs.toLayer(
  Effect.gen(function* () {
    const paths = yield* DesktopPaths.resolve
    const instance = createInstance({
      binary: () =>
        resolveBinary({
          env: process.env,
          resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
          developmentResourcesRoot: paths.developmentResourcesRoot,
        }),
      dataDir: () => join(app.getPath("userData"), "foldbase"),
    })

    // The instance is a child of this app; it goes when the app does.
    yield* Effect.addFinalizer(() => Effect.sync(() => void instance.stop()))
    app.once("will-quit", () => void instance.stop())

    return FoldbaseRpcs.of({
      FoldbaseRequest: (request) => Effect.promise(() => relay(request, instance.managed())),
      FoldbaseInstanceStatus: () => Effect.sync(instance.status),
      FoldbaseInstanceStart: () => Effect.promise(instance.start),
      FoldbaseInstanceStop: () => Effect.sync(instance.stop),
    })
  }),
)
