// Speech to text for the embedded Foldbase app, done by the desktop app: ffmpeg turns any recording into 16 kHz mono sound and
// whisper.cpp reads it. Both run as separate processes, so the window never waits on them, and a job reports its progress and can be
// cancelled. Finding the tools and the model follows Slate (lib/platform.mjs), so one install serves both.
import { spawn as nodeSpawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, readdirSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { basename, delimiter, join } from "node:path"

export type Tools = { ffmpeg: string; whisper: string; model: string }
export type Found = { tools?: Tools; missing: string[] }

// A GUI app is not started from a shell, so its PATH lacks the places package managers install to.
const EXTRA_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/usr/bin"]

export function findTools(input: {
  env: Record<string, string | undefined>
  home?: string
  exists?: (path: string) => boolean
  list?: (dir: string) => string[]
}): Found {
  const exists = input.exists ?? existsSync
  const list =
    input.list ??
    ((dir: string) => {
      try {
        return readdirSync(dir)
      } catch {
        return []
      }
    })
  const home = input.home ?? homedir()
  const dirs = [...(input.env.PATH ?? "").split(delimiter), ...EXTRA_DIRS].filter(Boolean)
  const which = (...names: (string | undefined)[]) =>
    names
      .filter((n): n is string => !!n)
      .flatMap((n) => (n.includes("/") ? [n] : dirs.map((d) => join(d, n))))
      .find(exists)

  const ffmpeg = which(input.env.FOLDBASE_FFMPEG, "ffmpeg")
  const whisper = which(input.env.FOLDBASE_WHISPER_BIN, "whisper-cli", "whisper-cpp")

  // Prefer small (speed and accuracy), then base, then the rest.
  const rank = (name: string) => (/small/.test(name) ? 0 : /base/.test(name) ? 1 : /medium|large/.test(name) ? 2 : 3)
  const model = (() => {
    if (input.env.FOLDBASE_WHISPER_MODEL && exists(input.env.FOLDBASE_WHISPER_MODEL))
      return input.env.FOLDBASE_WHISPER_MODEL
    const folders = [
      input.env.FOLDBASE_MODELS_DIR,
      join(home, ".foldbase", "models"),
      join(home, ".slate", "models"),
      join(home, ".cache", "whisper"),
    ]
    for (const dir of folders.filter((d): d is string => !!d)) {
      const found = list(dir)
        .filter((f) => /^ggml-.*\.bin$/.test(f))
        .sort((a, b) => rank(a) - rank(b))
      if (found.length) return join(dir, found[0])
    }
    return undefined
  })()

  const missing = [
    !ffmpeg && "ffmpeg",
    !whisper && "whisper.cpp (whisper-cli)",
    !model && "a Whisper model (a ggml-*.bin file)",
  ].filter((m): m is string => !!m)

  return { tools: ffmpeg && whisper && model ? { ffmpeg, whisper, model } : undefined, missing }
}

export type JobStatus = {
  state: "queued" | "running" | "done" | "failed" | "cancelled"
  progress: number
  reason?: string
  whisper?: string
  wav?: Uint8Array<ArrayBuffer>
  model?: string
}

type Job = JobStatus & { child?: ChildProcess; stop: boolean }

const MAX_BYTES = 500 * 1024 * 1024
const KEEP_MS = 10 * 60 * 1000
const WHISPER_SHARE = 0.95

export function createTranscriber(deps: {
  find: () => Found
  spawn?: typeof nodeSpawn
  temp?: () => Promise<string>
  maxRunMs?: number
}) {
  const spawn = deps.spawn ?? nodeSpawn
  const temp = deps.temp ?? (() => mkdtemp(join(tmpdir(), "foldbase-transcribe-")))
  const jobs = new Map<string, Job>()
  let tail: Promise<void> = Promise.resolve()

  const run = (job: Job, command: string, args: string[], onErr?: (text: string) => void) =>
    new Promise<{ code: number | null; err: string }>((resolve, reject) => {
      if (job.stop) return resolve({ code: null, err: "" })
      const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] })
      job.child = child
      let err = ""
      const timer = setTimeout(() => child.kill(), deps.maxRunMs ?? 60 * 60 * 1000)
      child.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString()
        err = (err + text).slice(-4000)
        onErr?.(text)
      })
      child.once("error", (e) => (clearTimeout(timer), reject(e)))
      child.once("close", (code) => (clearTimeout(timer), resolve({ code, err })))
    })

  async function work(job: Job, bytes: Uint8Array, lang: string, tools: Tools) {
    const dir = await temp()
    try {
      job.state = "running"
      await writeFile(join(dir, "in"), bytes)
      const wav = join(dir, "a.wav")
      const sound = await run(job, tools.ffmpeg, [
        "-v",
        "error",
        "-y",
        "-i",
        join(dir, "in"),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        wav,
      ])
      if (job.stop) return
      if (sound.code !== 0) throw new Error(`ffmpeg could not read the recording: ${sound.err.trim().slice(0, 200)}`)
      job.progress = 1 - WHISPER_SHARE

      const heard = await run(
        job,
        tools.whisper,
        ["-m", tools.model, "-f", wav, "-ojf", "-of", join(dir, "w"), "-l", lang, "--print-progress"],
        (text) => {
          for (const m of text.matchAll(/progress = (\d+)%/g))
            job.progress = Math.max(job.progress, 1 - WHISPER_SHARE + (WHISPER_SHARE * Number(m[1])) / 100)
        },
      )
      if (job.stop) return
      if (heard.code !== 0) throw new Error(`whisper could not read the recording: ${heard.err.trim().slice(-200)}`)

      job.whisper = await readFile(join(dir, "w.json"), "utf8")
      job.wav = new Uint8Array(await readFile(wav))
      job.model = basename(tools.model)
      job.progress = 1
      job.state = "done"
    } catch (error) {
      if (!job.stop) {
        job.state = "failed"
        job.reason = error instanceof Error ? error.message : String(error)
      }
    } finally {
      job.child = undefined
      await rm(dir, { recursive: true, force: true })
    }
  }

  return {
    available: () => {
      const { tools, missing } = deps.find()

      return { available: !!tools, missing }
    },

    /** Returns at once: the work happens in the background, one recording at a time so the machine stays usable. */
    start(bytes: Uint8Array, lang = "en") {
      const { tools, missing } = deps.find()

      if (!tools) return { reason: `Transcription needs ${missing.join(", ")}.` }
      if (bytes.byteLength === 0) return { reason: "That recording is empty." }
      if (bytes.byteLength > MAX_BYTES) return { reason: "That recording is larger than 500 MB." }
      if (!/^[a-z]{2,3}$|^auto$/.test(lang)) return { reason: "That is not a language code." }

      const id = randomUUID()
      const job: Job = { state: "queued", progress: 0, stop: false }
      jobs.set(id, job)
      tail = tail.then(() => (job.stop ? undefined : work(job, bytes, lang, tools))).catch(() => undefined)

      return { job: id }
    },

    /** The result is handed over once; after that the job is forgotten. A job nobody collects is dropped after ten minutes. */
    status(id: string): JobStatus {
      const job = jobs.get(id)

      if (!job) return { state: "failed", progress: 0, reason: "No such recording is being transcribed." }
      const { child: _child, stop: _stop, ...visible } = job

      if (job.state === "done" || job.state === "failed" || job.state === "cancelled")
        setTimeout(() => jobs.delete(id), job.state === "done" ? 0 : KEEP_MS)

      return visible
    },

    cancel(id: string) {
      const job = jobs.get(id)

      if (!job || job.state === "done" || job.state === "failed") return
      job.stop = true
      job.state = "cancelled"
      job.child?.kill()
    },
  }
}
