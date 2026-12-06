// Puts the real Foldbase app (the EODB app, from scores-patch-points/eodb) into public/foldbase-app, where the web and
// desktop builds both serve it and the "/" route shows it full-window. The source stays in the eodb repo; this is a
// build-time copy, gitignored, so foldcode never carries 43 MB of someone else's vendored editors.
//
//   bun run foldbase:app                              clone scores-patch-points/eodb into a cache and copy its app/
//   FOLDBASE_APP_SRC=~/code/eodb bun run foldbase:app copy from a checkout you already have (the repo root or its app/)
import { $ } from "bun"
import { cp, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

const root = resolve(import.meta.dir, "..")
const target = join(root, "public", "foldbase-app")

const checkout = await (async () => {
  if (process.env.FOLDBASE_APP_SRC) return resolve(process.env.FOLDBASE_APP_SRC.replace(/^~/, homedir()))

  const cache = join(root, "node_modules", ".cache", "eodb")
  if (existsSync(join(cache, ".git"))) await $`git -C ${cache} pull --ff-only`.quiet()
  else await $`git clone --depth 1 https://github.com/scores-patch-points/eodb.git ${cache}`.quiet()

  return cache
})()

const source = existsSync(join(checkout, "app", "index.html")) ? join(checkout, "app") : checkout
if (!existsSync(join(source, "index.html")))
  throw new Error(`${checkout} has no app/index.html — is it an eodb checkout?`)

// Server-side tooling, tests and deploy config are not part of what the browser runs.
const skip = new Set(["deploy", "test", "mailbox"])
await rm(target, { recursive: true, force: true })
await cp(source, target, {
  recursive: true,
  filter: (path) => {
    const rel = path.slice(source.length + 1)

    return !skip.has(rel.split("/")[0]) && !rel.endsWith(".md") && !rel.endsWith(".py")
  },
})

console.log(`foldbase app → ${target}`)
