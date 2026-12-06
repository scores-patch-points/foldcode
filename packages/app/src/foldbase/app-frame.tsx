import { useNavigate } from "@solidjs/router"
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { usePlatform } from "@/runtime/platform/platform"
import { devFetchText, devTranscribeBackend, transcriber, type HostFetch, type Transcribe } from "./host"

// Foldbase is the EODB app (scores-patch-points/eodb). It is a plain static app, so this shows it full-window and adds
// the one thing it does not have: Code, which opens foldcode's coding agent. The app itself is copied in at build time
// by `bun run foldbase:app` (see scripts/copy-foldbase-app.ts); nothing of it lives in this repository.

const BASE = `${import.meta.env.BASE_URL}foldbase-app/`

export function FoldbaseApp() {
  const navigate = useNavigate()
  const platform = usePlatform()
  const [missing, setMissing] = createSignal(false)
  let observer: MutationObserver | undefined

  // A dev server answers unknown paths with foldcode's own index.html, so ask for a file that is never HTML.
  onMount(() => {
    void fetch(`${BASE}sw.js`, { method: "HEAD" })
      .then((response) =>
        setMissing(!response.ok || !(response.headers.get("content-type") ?? "").includes("javascript")),
      )
      .catch(() => setMissing(true))
  })
  onCleanup(() => observer?.disconnect())

  // Same origin, so the sidebar can be reached. The app redraws it from scratch on every change, so keep the item present.
  const attach = (frame: HTMLIFrameElement) => {
    const doc = frame.contentDocument
    const win = frame.contentWindow as
      | (Window & {
          PHOSPHOR?: Record<string, string>
          foldbaseHost?: { fetchText?: HostFetch; transcribe?: Transcribe }
        })
      | null
    if (!doc || !win) return

    // What the page may not do for itself (read another site), the host does for it: the desktop app through its main
    // process, `vite dev` through its dev server.
    const read = platform.hostFetchText ?? (import.meta.env.DEV ? devFetchText : undefined)
    const backend = platform.hostTranscribe ?? (import.meta.env.DEV ? devTranscribeBackend : undefined)
    win.foldbaseHost = { fetchText: read, transcribe: backend && transcriber(backend) }

    const add = () => {
      const foot = doc.querySelector("#side .side-foot")
      if (!foot || doc.getElementById("host-code")) return

      const item = doc.createElement("div")
      item.id = "host-code"
      item.className = "it ni"
      item.innerHTML = `${win.PHOSPHOR?.code ?? ""}<span class="lb">Code</span>`
      item.addEventListener("click", () => navigate("/code"))
      foot.prepend(item)

      // Only the desktop app can draw web pages, so only it offers the Browser.
      if (platform.hostBrowser && !doc.getElementById("host-browser")) {
        const web = doc.createElement("div")
        web.id = "host-browser"
        web.className = "it ni"
        web.innerHTML = `${win.PHOSPHOR?.globe ?? ""}<span class="lb">Browser</span>`
        web.addEventListener("click", () => navigate("/browser"))
        foot.prepend(web)
      }
    }

    // Foldbase's own stylesheet draws a guide line beside nested sidebar items; here they are indented without it.
    if (!doc.getElementById("host-style")) {
      const style = doc.createElement("style")
      style.id = "host-style"
      style.textContent = "#side .dbkids, #side .nkids { border-left: 0 !important; }"
      doc.head.append(style)
    }

    observer?.disconnect()
    observer = new MutationObserver(add)
    observer.observe(doc.body, { childList: true, subtree: true })
    add()
  }

  return (
    <Show
      when={!missing()}
      fallback={
        <div
          style={{ padding: "48px", "max-width": "560px", margin: "0 auto", font: "14.5px/1.5 system-ui, sans-serif" }}
        >
          <h1 style={{ "font-size": "21px" }}>The Foldbase app is not in this build</h1>
          <p>
            It is copied in from the eodb repository. Run <code>bun run foldbase:app</code> in <code>packages/app</code>{" "}
            (set <code>FOLDBASE_APP_SRC</code> to use a checkout you already have), then reload.
          </p>
          <p>
            <a href="/code">Open Code</a>
          </p>
        </div>
      }
    >
      <iframe
        title="Foldbase"
        src={`${BASE}index.html`}
        allow="microphone; camera; clipboard-read; clipboard-write; fullscreen"
        onLoad={(event) => attach(event.currentTarget)}
        style={{ position: "fixed", inset: "0", width: "100%", height: "100%", border: "0", background: "#17171a" }}
      />
    </Show>
  )
}
