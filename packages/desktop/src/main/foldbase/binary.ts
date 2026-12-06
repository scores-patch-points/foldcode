import { existsSync } from "node:fs"
import { join } from "node:path"

const NAME = process.platform === "win32" ? "foldbase.exe" : "foldbase"

/**
 * Where the foldbase binary lives. FOLDBASE_BIN wins (a dev build), then the packaged resources folder, then the
 * development resources folder that `bun run foldbase:build` fills.
 */
export function resolveBinary(input: {
  env: Record<string, string | undefined>
  resourcesPath?: string
  developmentResourcesRoot: string
  exists?: (path: string) => boolean
}) {
  const exists = input.exists ?? existsSync
  const candidates = [
    input.env.FOLDBASE_BIN,
    input.resourcesPath && join(input.resourcesPath, NAME),
    join(input.developmentResourcesRoot, NAME),
  ]

  return candidates.find((path): path is string => !!path && exists(path))
}
