// The embedded Foldbase app is a web page, and a page may not read most other sites (calendar feeds among them). This is the
// desktop app doing it for the page: one GET of a web address, text back. Nothing else: no other methods, schemes or headers.

export type HostFetchResult = { status: number; contentType: string; body: string }

const LIMIT = 5 * 1024 * 1024
const TIMEOUT_MS = 20_000

const failed = (reason: string): HostFetchResult => ({ status: 0, contentType: "text/plain", body: reason })

export async function hostFetchText(address: string, send: typeof fetch = fetch): Promise<HostFetchResult> {
  const url = (() => {
    try {
      return new URL(address)
    } catch {
      return undefined
    }
  })()

  if (!url) return failed("That is not a web address.")
  if (url.protocol !== "http:" && url.protocol !== "https:") return failed("Only http and https addresses can be read.")
  if (url.username || url.password) return failed("The address must not carry a name and password.")

  try {
    const response = await send(url, {
      method: "GET",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "text/calendar, text/plain, */*" },
    })
    const reader = response.body?.getReader()
    const chunks: Uint8Array[] = []
    let size = 0

    while (reader) {
      const { done, value } = await reader.read()

      if (done) break
      size += value.byteLength
      if (size > LIMIT) {
        await reader.cancel()

        return failed("That address returned more than 5 MB.")
      }
      chunks.push(value)
    }

    return {
      status: response.status,
      contentType: response.headers.get("content-type") ?? "text/plain",
      body: new TextDecoder().decode(Buffer.concat(chunks)),
    }
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error))
  }
}
