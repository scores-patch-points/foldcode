import { describe, expect, test } from "bun:test"
import { transcriber } from "./host"

type Status = Awaited<ReturnType<NonNullable<Parameters<typeof transcriber>[0]>["status"]>>

/** a backend that plays the given statuses in order, one per poll */
function backend(script: Status[], start: { job?: string; reason?: string } = { job: "j1" }) {
  const seen = { started: [] as [Uint8Array, string][], cancelled: [] as string[], polls: 0 }

  return {
    seen,
    api: {
      available: async () => ({ available: true, missing: [] }),
      start: async (bytes: Uint8Array<ArrayBuffer>, lang: string) => (seen.started.push([bytes, lang]), start),
      status: async () => script[Math.min(seen.polls++, script.length - 1)]!,
      cancel: async (job: string) => void seen.cancelled.push(job),
    },
  }
}

const running = (progress: number): Status => ({ state: "running", progress })
const nap = () => Promise.resolve()

describe("the transcription bridge", () => {
  test("hands the recording over, reports progress as it comes, and returns the reading", async () => {
    const wav = new Uint8Array([1, 2])
    const b = backend([
      running(0.1),
      running(0.6),
      { state: "done", progress: 1, whisper: '{"transcription":[]}', model: "ggml-base.en.bin", wav },
    ])
    const progress: number[] = []
    const result = await transcriber(b.api, nap).run(new Uint8Array([7]), {
      lang: "en",
      onProgress: (p) => progress.push(p),
    })

    expect(result).toEqual({ ok: true, whisper: { transcription: [] }, wav, model: "ggml-base.en.bin" })
    expect(progress).toEqual([0.1, 0.6, 1])
    expect(b.seen.started[0]![1]).toBe("en")
  })

  test("polls at a steady, gentle pace while it waits", async () => {
    const b = backend([running(0), running(0.2), { state: "done", progress: 1, whisper: "{}" }])
    const naps: number[] = []

    await transcriber(b.api, async (ms) => void naps.push(ms)).run(new Uint8Array([1]))

    expect(naps).toEqual([250, 250])
  })

  test("a refusal to start comes back with its reason and nothing is polled", async () => {
    const b = backend([], { reason: "Transcription needs ffmpeg." })
    const result = await transcriber(b.api, nap).run(new Uint8Array([1]))

    expect(result).toEqual({ ok: false, reason: "Transcription needs ffmpeg." })
    expect(b.seen.polls).toBe(0)
  })

  test("a failed job returns its reason", async () => {
    const b = backend([{ state: "failed", progress: 0.05, reason: "ffmpeg could not read the recording" }])

    expect(await transcriber(b.api, nap).run(new Uint8Array([1]))).toEqual({
      ok: false,
      reason: "ffmpeg could not read the recording",
    })
  })

  test("aborting cancels the job and ends with a cancelled result", async () => {
    const b = backend([running(0.1), running(0.2), { state: "cancelled", progress: 0.2 }])
    const abort = new AbortController()
    const result = await transcriber(b.api, async () => abort.abort()).run(new Uint8Array([1]), {
      signal: abort.signal,
    })

    expect(result).toEqual({ ok: false, reason: "Cancelled.", cancelled: true })
    expect(b.seen.cancelled).toEqual(["j1"])
  })

  test("aborting before it starts cancels at once", async () => {
    const b = backend([running(0)])
    const abort = new AbortController()

    abort.abort()
    const result = await transcriber(b.api, nap).run(new Uint8Array([1]), { signal: abort.signal })

    expect(result).toMatchObject({ ok: false, cancelled: true })
    expect(b.seen.cancelled).toEqual(["j1"])
  })

  test("a backend that throws is a failure with a reason, not an exception", async () => {
    const api = { ...backend([]).api, start: async () => Promise.reject(new Error("the desktop app did not answer")) }

    expect(await transcriber(api, nap).run(new Uint8Array([1]))).toEqual({
      ok: false,
      reason: "the desktop app did not answer",
    })
  })

  test("availability is false when the backend cannot be asked", async () => {
    const api = { ...backend([]).api, available: async () => Promise.reject(new Error("no")) }

    expect(await transcriber(api, nap).available()).toBe(false)
  })
})
