import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { EventEmitter } from "node:events"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { createTranscriber, findTools, type Found } from "./transcribe"

describe("finding the tools", () => {
  const files = [
    "/opt/homebrew/bin/ffmpeg",
    "/opt/homebrew/bin/whisper-cli",
    "/h/.cache/whisper/ggml-base.en.bin",
    "/h/.cache/whisper/ggml-small.en.bin",
    "/h/.cache/whisper/ggml-tiny.bin",
  ]
  const find = (env: Record<string, string>, have = files) =>
    findTools({
      env,
      home: "/h",
      exists: (p) => have.includes(p),
      list: (dir) => have.filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1)),
    })

  test("finds them where package managers install, even when a GUI app's PATH is bare, and prefers the small model", () => {
    const found = find({ PATH: "/usr/bin" })

    expect(found.missing).toEqual([])
    expect(found.tools).toEqual({
      ffmpeg: "/opt/homebrew/bin/ffmpeg",
      whisper: "/opt/homebrew/bin/whisper-cli",
      model: "/h/.cache/whisper/ggml-small.en.bin",
    })
  })

  test("an explicit setting beats what is found", () => {
    const have = [...files, "/x/ffmpeg2", "/x/model.bin"]
    const found = find({ FOLDBASE_FFMPEG: "/x/ffmpeg2", FOLDBASE_WHISPER_MODEL: "/x/model.bin" }, have)

    expect(found.tools?.ffmpeg).toBe("/x/ffmpeg2")
    expect(found.tools?.model).toBe("/x/model.bin")
  })

  test("says exactly what is missing", () => {
    expect(find({}, []).missing).toEqual(["ffmpeg", "whisper.cpp (whisper-cli)", "a Whisper model (a ggml-*.bin file)"])
    expect(find({}, ["/opt/homebrew/bin/ffmpeg"]).missing).toEqual([
      "whisper.cpp (whisper-cli)",
      "a Whisper model (a ggml-*.bin file)",
    ])
    expect(find({}, []).tools).toBeUndefined()
  })
})

const tools: Found = { tools: { ffmpeg: "ffmpeg", whisper: "whisper", model: "/m/ggml-base.en.bin" }, missing: [] }

type Step = { code: number | null; stderr?: string[]; write?: (dir: string) => Promise<void>; hold?: boolean }

/** stands in for ffmpeg and whisper: each call plays the next step, writing the files the real tool would */
function fakeRun(steps: Step[]) {
  const killed: string[] = []
  const calls: string[][] = []
  const spawn = ((command: string, args: string[]) => {
    const step = steps.shift()!
    const child = new EventEmitter() as EventEmitter & { stderr: EventEmitter; kill: () => void }
    child.stderr = new EventEmitter()
    child.kill = () => {
      killed.push(command)
      setImmediate(() => child.emit("close", null))
    }
    calls.push([command, ...args])
    setImmediate(async () => {
      for (const text of step.stderr ?? []) child.stderr.emit("data", Buffer.from(text))
      const out = args.indexOf("-of")
      await step.write?.(out >= 0 ? join(args[out + 1]!, "..") : join(args.at(-1)!, ".."))
      if (!step.hold) child.emit("close", step.code)
    })

    return child
  }) as never

  return { spawn, killed, calls }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await wait(5)
}
// Polls the way a page does and returns the last status seen, because the result is handed over only once.
const finish = async (t: ReturnType<typeof createTranscriber>, job: string, ms = 1000) => {
  for (let i = 0; i < ms / 5; i++) {
    const status = t.status(job)

    if (["done", "failed", "cancelled"].includes(status.state)) return status
    await wait(5)
  }

  return t.status(job)
}
const dir = () => mkdtemp(join(tmpdir(), "tx-test-"))
const WHISPER_JSON = JSON.stringify({ transcription: [{ text: " hi", tokens: [] }] })

describe("transcribing", () => {
  const ok: Step[] = [
    { code: 0, write: (d) => writeFile(join(d, "a.wav"), new Uint8Array([1, 2, 3, 4])) },
    {
      code: 0,
      stderr: ["whisper_print_progress_callback: progress = 40%\n", "progress = 100%\n"],
      write: (d) => writeFile(join(d, "w.json"), WHISPER_JSON),
    },
  ]

  test("starting returns at once, before any work is done", () => {
    const run = fakeRun([...ok])
    const t = createTranscriber({ find: () => tools, spawn: run.spawn })
    const started = t.start(new Uint8Array([1]), "en")

    expect(started.job).toBeString()
    expect(t.status(started.job!).state).toBe("queued")
    expect(run.calls).toEqual([])
  })

  test("runs ffmpeg to 16 kHz mono, then whisper for full JSON, and hands the result over once", async () => {
    const run = fakeRun([...ok])
    const t = createTranscriber({ find: () => tools, spawn: run.spawn })
    const { job } = t.start(new Uint8Array([9, 9]), "en")

    const done = await finish(t, job!)

    expect(done).toMatchObject({ state: "done", progress: 1, model: "ggml-base.en.bin" })
    expect(done.whisper).toBe(WHISPER_JSON)
    expect([...done.wav!]).toEqual([1, 2, 3, 4])
    expect(run.calls[0]).toEqual(expect.arrayContaining(["ffmpeg", "-vn", "-ac", "1", "-ar", "16000"]))
    expect(run.calls[1]).toEqual(
      expect.arrayContaining(["whisper", "-m", "/m/ggml-base.en.bin", "-ojf", "-l", "en", "--print-progress"]),
    )

    await wait(10)
    expect(t.status(job!).state).toBe("failed")
  })

  test("progress follows whisper's own report", async () => {
    const run = fakeRun([
      { code: 0, write: (d) => writeFile(join(d, "a.wav"), new Uint8Array([1])) },
      { code: 0, stderr: ["progress = 50%\n"], hold: true, write: async () => {} },
    ])
    const t = createTranscriber({ find: () => tools, spawn: run.spawn })
    const { job } = t.start(new Uint8Array([1]), "en")

    await until(() => t.status(job!).progress > 0.4)
    const during = t.status(job!)

    expect(during.state).toBe("running")
    expect(during.progress).toBeGreaterThan(0.45)
    expect(during.progress).toBeLessThan(0.6)
    t.cancel(job!)
  })

  test("a recording ffmpeg cannot read fails with a reason, not a hang", async () => {
    const run = fakeRun([{ code: 1, stderr: ["Invalid data found when processing input"] }])
    const t = createTranscriber({ find: () => tools, spawn: run.spawn })
    const { job } = t.start(new Uint8Array([1]), "en")

    const failed = await finish(t, job!)

    expect(failed.state).toBe("failed")
    expect(failed.reason).toContain("Invalid data found")
  })

  test("cancelling stops the running tool and ends the job", async () => {
    const run = fakeRun([{ code: 0, hold: true }])
    const t = createTranscriber({ find: () => tools, spawn: run.spawn })
    const { job } = t.start(new Uint8Array([1]), "en")

    await until(() => run.calls.length === 1)
    t.cancel(job!)
    await until(() => run.killed.length === 1)

    expect(run.killed).toEqual(["ffmpeg"])
    expect(t.status(job!).state).toBe("cancelled")
  })

  test("a recording cancelled while it waits its turn is never run", async () => {
    const run = fakeRun([{ code: 0, hold: true }])
    const t = createTranscriber({ find: () => tools, spawn: run.spawn })
    const first = t.start(new Uint8Array([1]), "en")
    const second = t.start(new Uint8Array([2]), "en")

    await until(() => run.calls.length === 1)
    t.cancel(second.job!)
    t.cancel(first.job!)
    await wait(30)

    expect(run.calls.length).toBe(1)
    expect(t.status(second.job!).state).toBe("cancelled")
  })

  const refused: [string, () => ReturnType<ReturnType<typeof createTranscriber>["start"]>][] = [
    [
      "missing tools",
      () => createTranscriber({ find: () => ({ missing: ["ffmpeg"] }) }).start(new Uint8Array([1]), "en"),
    ],
    ["an empty recording", () => createTranscriber({ find: () => tools }).start(new Uint8Array(), "en")],
    [
      "a language that is not a code",
      () => createTranscriber({ find: () => tools }).start(new Uint8Array([1]), "english; rm -rf /"),
    ],
  ]

  test.each(refused)("refuses %s with a reason and starts nothing", (_name, start) => {
    const result = start()

    expect(result.job).toBeUndefined()
    expect(result.reason).toBeString()
  })

  test("an unknown job is reported, not thrown", () => {
    expect(createTranscriber({ find: () => tools }).status("nope").state).toBe("failed")
  })
})

// The real thing: speak a sentence, run the real ffmpeg and whisper.cpp on it, and check what comes out.
const real = findTools({ env: process.env })
const say = spawnSync("which", ["say"]).status === 0
const realTest = real.tools && say ? test : test.skip

describe("end to end, with the real tools", () => {
  realTest(
    "a spoken sentence comes back as text, with word timings and the sound it was read from",
    async () => {
      const work = await dir()
      const spoken = join(work, "speech.aiff")

      expect(
        spawnSync("say", ["-v", "Samantha", "-o", spoken, "The quick brown fox jumps over the lazy dog."]).status,
      ).toBe(0)

      const t = createTranscriber({ find: () => findTools({ env: process.env }) })
      const started = t.start(new Uint8Array(await readFile(spoken)), "en")

      expect(started.job).toBeString()
      const result = await finish(t, started.job!, 40_000)

      expect(result.reason).toBeUndefined()
      expect(result.state).toBe("done")

      const heard = JSON.parse(result.whisper!) as {
        transcription: { text: string; tokens: { text: string; offsets: { from: number; to: number } }[] }[]
      }
      const text = heard.transcription
        .map((s) => s.text)
        .join(" ")
        .toLowerCase()
        .replace(/[^a-z ]/g, " ")

      for (const word of ["quick", "brown", "fox", "lazy", "dog"]) expect(text).toContain(word)

      const spokenTokens = heard.transcription.flatMap((s) => s.tokens).filter((x) => !/^\[.*\]$/.test(x.text.trim()))
      expect(spokenTokens.length).toBeGreaterThan(5)
      expect(spokenTokens.every((x) => x.offsets.to >= x.offsets.from)).toBe(true)
      expect(spokenTokens.at(-1)!.offsets.to).toBeGreaterThan(spokenTokens[0]!.offsets.from)

      // the wav it hands back is what whisper heard: 16 kHz, mono, 16-bit
      const header = new DataView(result.wav!.buffer, result.wav!.byteOffset)
      expect(new TextDecoder().decode(result.wav!.subarray(0, 4))).toBe("RIFF")
      expect(header.getUint16(22, true)).toBe(1)
      expect(header.getUint32(24, true)).toBe(16000)
      expect(result.model).toMatch(/^ggml-.*\.bin$/)
    },
    60_000,
  )

  realTest(
    "a recording that is not audio fails with a reason",
    async () => {
      const t = createTranscriber({ find: () => findTools({ env: process.env }) })
      const started = t.start(new TextEncoder().encode("this is not a recording"), "en")

      await until(() => t.status(started.job!).state === "failed")
      expect(t.status(started.job!).reason).toContain("ffmpeg")
    },
    30_000,
  )
})
