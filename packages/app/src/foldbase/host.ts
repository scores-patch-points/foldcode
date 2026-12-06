import type { Platform } from "@/runtime/platform/platform"

// What the embedded Foldbase app may ask of the host (the desktop app, or `vite dev` standing in for it). It is a page, so it may not read
// other sites or run programs; the host does that for it and hands back text. Reached from the page as `window.foldbaseHost`.

export type HostFetch = (url: string) => Promise<{ status: number; contentType: string; body: string }>

type Backend = NonNullable<Platform["hostTranscribe"]>
type Status = Awaited<ReturnType<Backend["status"]>>

export type TranscribeResult =
  | { ok: true; whisper: unknown; wav?: Uint8Array; model: string }
  | { ok: false; reason: string; cancelled?: boolean }

export type Transcribe = {
  available(): Promise<boolean>
  /** Resolves when the recording has been read. Progress is 0..1; aborting the signal cancels the work. */
  run(
    bytes: Uint8Array<ArrayBuffer>,
    options?: { lang?: string; onProgress?: (fraction: number) => void; signal?: AbortSignal },
  ): Promise<TranscribeResult>
}

const POLL_MS = 250

export function transcriber(
  backend: Backend,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
): Transcribe {
  return {
    available: () =>
      backend
        .available()
        .then((r) => r.available)
        .catch(() => false),

    async run(bytes, { lang = "en", onProgress, signal } = {}) {
      const started: { job?: string; reason?: string } = await backend
        .start(bytes, lang)
        .catch((e: unknown) => ({ reason: e instanceof Error ? e.message : String(e) }))

      if (!started.job) return { ok: false, reason: started.reason ?? "Transcription could not start." }
      const job = started.job
      const stop = () => void backend.cancel(job).catch(() => undefined)

      if (signal?.aborted) {
        stop()

        return { ok: false, reason: "Cancelled.", cancelled: true }
      }
      signal?.addEventListener("abort", stop, { once: true })

      try {
        while (true) {
          const status = await backend.status(job)

          onProgress?.(status.progress)
          if (status.state === "done")
            return { ok: true, whisper: JSON.parse(status.whisper ?? "{}"), wav: status.wav, model: status.model ?? "" }
          if (status.state === "failed")
            return { ok: false, reason: status.reason ?? "The recording could not be read." }
          if (status.state === "cancelled") return { ok: false, reason: "Cancelled.", cancelled: true }
          await sleep(POLL_MS)
        }
      } finally {
        signal?.removeEventListener("abort", stop)
      }
    },
  }
}

const json = (response: Response) => response.json()

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

/** `vite dev`'s stand-in for the desktop app's transcription (see the host-transcribe relay in vite.config.ts) */
export const devTranscribeBackend: Backend = {
  available: () => fetch("/__host-transcribe/available").then(json),
  start: (bytes, lang) =>
    fetch(`/__host-transcribe/start?lang=${encodeURIComponent(lang)}`, { method: "POST", body: bytes }).then(json),
  status: (job) =>
    fetch(`/__host-transcribe/status?job=${encodeURIComponent(job)}`)
      .then(json)
      .then((s: Omit<Status, "wav"> & { wav?: string }) => ({ ...s, wav: s.wav ? fromBase64(s.wav) : undefined })),
  cancel: (job) =>
    fetch(`/__host-transcribe/cancel?job=${encodeURIComponent(job)}`, { method: "POST" }).then(() => undefined),
}

export const devFetchText: HostFetch = (url) => fetch(`/__host-fetch?url=${encodeURIComponent(url)}`).then(json)
