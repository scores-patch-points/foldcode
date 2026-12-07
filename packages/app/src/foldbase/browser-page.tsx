import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { usePlatform } from "@/runtime/platform/platform"
import { CodeBreadcrumb } from "./code-crumb"

// The Browser tool: an address bar over a hole the desktop app fills with a page view. Closing the tool forgets what the pages kept.

type State = Awaited<ReturnType<NonNullable<ReturnType<typeof usePlatform>["hostBrowser"]>["state"]>>

const idle: State = { open: false, url: "", title: "", loading: false, canBack: false, canForward: false }

export function BrowserPage() {
  const host = usePlatform().hostBrowser
  const [state, setState] = createSignal<State>(idle)
  const [text, setText] = createSignal("")
  let editing = false
  let hole: HTMLDivElement | undefined
  let poll: ReturnType<typeof setInterval> | undefined

  const place = () => {
    if (!host || !hole) return
    const box = hole.getBoundingClientRect()
    void host.bounds({ x: box.left, y: box.top, width: box.width, height: box.height, visible: state().open })
  }

  const refresh = async () => {
    if (!host) return
    const next = await host.state().catch(() => idle)
    setState(next)
    if (!editing) setText(next.url)
    place()
  }

  onMount(() => {
    if (!host) return
    const observer = new ResizeObserver(place)
    if (hole) observer.observe(hole)
    window.addEventListener("resize", place)
    poll = setInterval(() => void refresh(), 250)
    void refresh()
    onCleanup(() => {
      observer.disconnect()
      window.removeEventListener("resize", place)
    })
  })
  onCleanup(() => {
    clearInterval(poll)
    void host?.close()
  })

  const go = (event: Event) => {
    event.preventDefault()
    editing = false
    void host?.open(text()).then(refresh)
  }

  const button = (label: string, on: boolean, run: () => void, glyph: string) => (
    <button
      type="button"
      aria-label={label}
      disabled={!on}
      onClick={run}
      style={{
        width: "30px",
        height: "30px",
        background: "none",
        border: "0",
        "border-radius": "6px",
        color: "inherit",
        opacity: on ? "1" : "0.35",
        cursor: on ? "pointer" : "default",
        font: "16px system-ui",
      }}
    >
      {glyph}
    </button>
  )

  return (
    <div
      style={{
        position: "fixed",
        inset: "0",
        display: "flex",
        "flex-direction": "column",
        background: "#17171a",
        color: "#e8e8ec",
      }}
    >
      <CodeBreadcrumb name="Browser" />
      <Show
        when={host}
        fallback={
          <p style={{ padding: "24px", font: "14.5px/1.5 system-ui, sans-serif", color: "#9a9aa4" }}>
            The Browser is part of the desktop app.
          </p>
        }
      >
        <form onSubmit={go} style={{ display: "flex", gap: "4px", padding: "4px 12px 8px", "align-items": "center" }}>
          {button("Back", state().canBack, () => void host?.navigate("back"), "‹")}
          {button("Forward", state().canForward, () => void host?.navigate("forward"), "›")}
          {button(
            state().loading ? "Stop" : "Reload",
            state().open,
            () => void host?.navigate(state().loading ? "stop" : "reload"),
            state().loading ? "×" : "↻",
          )}
          <input
            aria-label="Address"
            placeholder="Search or enter an address"
            value={text()}
            onFocus={(event) => {
              editing = true
              event.currentTarget.select()
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return
              setText(state().url)
              event.currentTarget.blur()
            }}
            onBlur={() => (editing = false)}
            onInput={(event) => setText(event.currentTarget.value)}
            spellcheck={false}
            autocapitalize="off"
            style={{
              flex: "1",
              height: "32px",
              padding: "0 12px",
              background: "#232328",
              color: "inherit",
              border: "1px solid #34343b",
              "border-radius": "16px",
              font: "14px system-ui",
              outline: "0",
            }}
          />
        </form>
        <div ref={hole} style={{ flex: "1", "min-height": "0", position: "relative" }}>
          <Show when={!state().open}>
            <p style={{ padding: "24px", font: "14.5px/1.5 system-ui, sans-serif", color: "#9a9aa4" }}>
              Pages here keep no cookies or history; closing the Browser forgets everything.
            </p>
          </Show>
          <Show when={state().error}>
            <p style={{ padding: "24px", font: "14.5px/1.5 system-ui, sans-serif" }}>
              Could not load the page: {state().error}
            </p>
          </Show>
        </div>
      </Show>
    </div>
  )
}
