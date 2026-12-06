// Builds the foldbase binary the desktop app bundles and can start for the user (resources/foldbase).
//
//   bun run foldbase:build                         clone dotlabshq/foldbase into a cache and build for this machine
//   FOLDBASE_SRC=~/code/foldbase bun run foldbase:build    build from a checkout you already have
//   FOLDBASE_GOOS=darwin FOLDBASE_GOARCH=arm64 …   cross-compile (the Go build is CGO-free)
import { $ } from "bun"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

const root = resolve(import.meta.dir, "..")
const goos = process.env.FOLDBASE_GOOS ?? process.platform.replace("win32", "windows")
const out = join(root, "resources", goos === "windows" ? "foldbase.exe" : "foldbase")

const source = await (async () => {
  if (process.env.FOLDBASE_SRC) return resolve(process.env.FOLDBASE_SRC.replace(/^~/, homedir()))

  const cache = join(root, "node_modules", ".cache", "foldbase")
  if (existsSync(join(cache, ".git"))) await $`git -C ${cache} pull --ff-only`.quiet()
  else await $`git clone --depth 1 https://github.com/dotlabshq/foldbase.git ${cache}`.quiet()

  return cache
})()

if (!existsSync(join(source, "go", "main.go"))) throw new Error(`${source} does not look like a foldbase checkout (no go/main.go)`)

// GOWORK=off: foldbase's justfile builds this way, so a surrounding go.work cannot change what is compiled.
await $`go build -o ${out} .`
  .cwd(join(source, "go"))
  .env({
    ...process.env,
    GOWORK: "off",
    CGO_ENABLED: "0",
    GOOS: goos,
    ...(process.env.FOLDBASE_GOARCH ? { GOARCH: process.env.FOLDBASE_GOARCH } : {}),
  })

console.log(`foldbase → ${out}`)
