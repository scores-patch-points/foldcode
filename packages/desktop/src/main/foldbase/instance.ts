import { type ChildProcess, spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdirSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import type { ManagedTarget } from "./relay"
import { mintServiceToken } from "./token"

export type InstanceStatus = { available: boolean; running: boolean; url?: string; error?: string }

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port"))))
    })
  })

const alive = async (url: string) => {
  try {
    return (await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(500) })).ok
  } catch {
    return false
  }
}

/**
 * One foldbase this app owns: a private sibling bound to a loopback-chosen port, with its own random secret and a
 * database file in the app's data folder. Auth is service-jwt rather than none, because foldbase listens on every
 * interface and an open instance would be readable from the network.
 */
export function createInstance(input: { binary: () => string | undefined; dataDir: () => string }) {
  let child: ChildProcess | undefined
  let state: { url: string; origin: string; secret: string } | undefined
  let starting: Promise<InstanceStatus> | undefined
  let failure: string | undefined

  const status = (): InstanceStatus => ({
    available: !!input.binary(),
    running: !!state,
    url: state?.url,
    error: failure,
  })

  const stop = () => {
    const current = child
    child = undefined
    state = undefined
    current?.kill()

    return status()
  }

  const start = (): Promise<InstanceStatus> => {
    if (state) return Promise.resolve(status())
    if (starting) return starting

    return (starting = (async () => {
      failure = undefined
      const binary = input.binary()

      if (!binary) {
        failure = "foldbase binary not found — run `bun run foldbase:build` in packages/desktop, or set FOLDBASE_BIN"

        return status()
      }

      const port = await freePort()
      const secret = randomBytes(32).toString("hex")
      const dir = input.dataDir()
      mkdirSync(dir, { recursive: true })

      const spawned = spawn(binary, [], {
        env: {
          PATH: process.env.PATH,
          PORT: String(port),
          DB_URL: `file:${join(dir, "foldbase.db")}`,
          FOLDBASE_AUTH: "service-jwt",
          FOLDBASE_JWT_SECRET: secret,
          NODE_ENV: "production",
        },
        stdio: "ignore",
      })
      spawned.once("exit", (code) => {
        if (child !== spawned) return
        child = undefined
        state = undefined
        failure = `foldbase exited (code ${code})`
      })
      child = spawned

      const url = `http://127.0.0.1:${port}`

      for (let attempt = 0; attempt < 50; attempt++) {
        if (child !== spawned) return status()
        if (await alive(url)) {
          state = { url, origin: url, secret }

          return status()
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }

      failure = "foldbase did not become ready"
      stop()

      return status()
    })().finally(() => (starting = undefined)))
  }

  const managed = (): ManagedTarget | undefined => {
    const current = state

    return current && { origin: current.origin, token: () => mintServiceToken(current.secret) }
  }

  return { status, start, stop, managed }
}
