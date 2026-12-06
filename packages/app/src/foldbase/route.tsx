import "./foldbase.css"
import { useNavigate } from "@solidjs/router"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, type JSX, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { defaultConfig, FoldbaseError, foldbase, tail, useRelay, type FoldbaseConfig, type StoredEvent } from "./client"
import { highlight } from "./json"
import { usePlatform } from "@/runtime/platform/platform"

const STORAGE_KEY = "foldbase.connection"

type Stage = "emit" | "log" | "fold" | "models" | "query" | "connect"

const TITLES: Record<Stage, string> = {
  emit: "Emit event",
  log: "Log",
  fold: "Fold rules",
  models: "Read models",
  query: "Query",
  connect: "Connection",
}

function loadConfig(): FoldbaseConfig {
  try {
    return { ...defaultConfig, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") }
  } catch {
    return defaultConfig
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Foldbase denies every read until a select policy exists; say so instead of showing a bare 403.
const hint = (error: unknown) =>
  error instanceof FoldbaseError && error.status === 403
    ? `${error.message}\n\nFoldbase is deny-by-default: register a select policy for this read model under "fold".`
    : message(error)

function Mark() {
  // The cube from the EODB app's brand mark.
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <polygon points="22.4,39.6 41.6,39.6 41.6,58.8 22.4,58.8" fill="#0b1220" opacity=".85" />
      <polygon points="8,39.6 22.4,39.6 22.4,25.2 8,25.2" fill="#0b1220" opacity=".4" />
      <polygon points="41.6,39.6 22.4,25.2 36.8,6 56,20.4" fill="#0b1220" />
    </svg>
  )
}

export function FoldbaseRoute() {
  const navigate = useNavigate()
  const platform = usePlatform()
  // Desktop: requests go through the main process, which also owns the bundled instance. Set before any request.
  useRelay(platform.foldbase?.request)
  const [instance, setInstance] = createSignal<{ available: boolean; running: boolean; url?: string; error?: string }>()
  void platform.foldbase?.instance.status().then(setInstance)
  const [config, setConfig] = createStore<FoldbaseConfig>(loadConfig())
  const [stage, setStage] = createSignal<Stage>("log")
  const [model, setModel] = createSignal<string>()
  const [nonce, setNonce] = createSignal(0)
  const plain = () => ({ ...config })

  createEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(plain())))

  const [health] = createResource(
    () => [config.url, nonce()] as const,
    () => foldbase.health(plain()),
  )
  const names = () => (health.error ? [] : (health()?.projections ?? []))
  const state = () => (health.loading ? "wait" : health.error ? "off" : "on")

  const toggleInstance = async () => {
    const control = platform.foldbase?.instance
    if (!control) return
    const next = await (instance()?.running ? control.stop() : control.start())
    setInstance(next)
    // Point the screen at the instance we just started; the token stays in the main process.
    if (next.running && next.url) {
      setConfig({ url: next.url, token: undefined })
      setNonce((n) => n + 1)
    }
  }

  const item = (target: Stage, label: string, picked?: string) => (
    <button
      class="fb-it"
      classList={{ sub: !!picked }}
      aria-current={stage() === target && model() === picked ? "page" : undefined}
      onClick={() => (setModel(picked), setStage(target))}
    >
      {label}
    </button>
  )

  const field = (label: string, key: keyof FoldbaseConfig, placeholder: string, type = "text"): JSX.Element => (
    <label>
      {label}
      <input
        class="fb-in"
        type={type}
        placeholder={placeholder}
        value={config[key] ?? ""}
        onInput={(e) => setConfig(key, (e.currentTarget.value || (key === "url" || key === "tenant" ? "" : undefined)) as never)}
      />
    </label>
  )

  return (
    <div class="fb">
      <aside class="fb-side">
        <div class="fb-brand">
          <span class="fb-logo">
            <Mark />
          </span>
          <div>
            Foldbase
            <small>{config.tenant || "no tenant"}</small>
          </div>
        </div>
        <button class="fb-new" onClick={() => (setModel(undefined), setStage("emit"))}>
          + Emit event
        </button>
        <div class="fb-sideh">WORKSPACE</div>
        {item("log", "Log")}
        {item("fold", "Fold rules")}
        {item("query", "Query")}
        <div class="fb-sideh">TOOLS</div>
        <button class="fb-it" onClick={() => navigate("/code")}>
          Code
        </button>
        <div class="fb-sideh">READ MODELS</div>
        <For each={names()} fallback={<div class="fb-it sub" style={{ color: "var(--mut)", cursor: "default" }}>none yet</div>}>
          {(name) => item("models", name, name)}
        </For>
        <div class="fb-grow" />
        <div class="fb-status" data-state={state()} data-slot="foldbase-status">
          <span class="fb-dot" />
          {state() === "wait" ? "connecting…" : state() === "off" ? "offline" : "connected"}
        </div>
        {item("connect", "Connection")}
      </aside>

      <section class="fb-main">
        <div class="fb-crumb">
          <span>Foldbase</span>
          <span>›</span>
          <span>{config.tenant}</span>
          <span>›</span>
          <span>{TITLES[stage()]}</span>
        </div>
        <Show when={state() === "off" && stage() !== "connect"}>
          <div class="fb-out" data-tone="bad" role="alert" style={{ "margin-top": "12px" }}>
            {`No foldbase answering at ${config.url}\n${message(health.error)}\nStart one, or open Connection.`}
          </div>
        </Show>
        <Show when={stage() === "emit"}>
          <EmitView config={plain} />
        </Show>
        <Show when={stage() === "log"}>
          <LogView config={plain} />
        </Show>
        <Show when={stage() === "fold"}>
          <DefinitionsView config={plain} onChange={() => setNonce((n) => n + 1)} />
        </Show>
        <Show when={stage() === "models"}>
          <ModelsView config={plain} names={names()} selected={model()} onSelect={setModel} />
        </Show>
        <Show when={stage() === "query"}>
          <QueryView config={plain} names={names()} />
        </Show>
        <Show when={stage() === "connect"}>
          <section>
            <Heading title="Connection">Which foldbase this screen talks to, as which tenant, and who the policies see you as.</Heading>
            <div class="fb-form">
              {field("Instance", "url", "http://localhost:3001")}
              {field("Tenant", "tenant", "demo")}
              {field("Service token (optional)", "token", "", "password")}
              {field("View as (X-Auth-Uid)", "uid", "alice")}
              {field("Role (X-Auth-Role)", "role", "*")}
              <div class="fb-bar">
                <button class="fb-btn" data-primary onClick={() => setNonce((n) => n + 1)}>
                  Connect
                </button>
                <Show when={platform.foldbase && instance()}>
                  {(status) => (
                    <button
                      class="fb-btn"
                      disabled={!status().available && !status().running}
                      onClick={toggleInstance}
                    >
                      {status().running ? "Stop local foldbase" : "Start local foldbase"}
                    </button>
                  )}
                </Show>
              </div>
              <Show when={instance()?.error}>
                <div class="fb-out" data-tone="warn">
                  {instance()?.error}
                </div>
              </Show>
              <Show when={platform.foldbase && instance() && !instance()?.available}>
                <div class="fb-out">The foldbase binary is not bundled in this build. Run `bun run foldbase:build` in packages/desktop.</div>
              </Show>
            </div>
          </section>
        </Show>
      </section>
    </div>
  )
}

type View = { config: () => FoldbaseConfig }

function Heading(props: { title: string; children: string }) {
  return (
    <>
      <h1 class="fb-h">{props.title}</h1>
      <p class="fb-sub">{props.children}</p>
    </>
  )
}

function Out(props: { text?: string; tone?: "ok" | "warn" | "bad" }) {
  return (
    <Show when={props.text}>
      <pre class="fb-out" data-tone={props.tone ?? "bad"} role={props.tone === "bad" || !props.tone ? "alert" : undefined}>
        {props.text}
      </pre>
    </Show>
  )
}

function Json(props: { value: unknown }) {
  // eslint-disable-next-line solid/no-innerhtml -- highlight() escapes the text before wrapping tokens
  return <span class="fb-json" innerHTML={highlight(props.value)} />
}

function LogView(props: View) {
  const [events, setEvents] = createSignal<StoredEvent[]>([])
  const [error, setError] = createSignal<string>()
  const [live, setLive] = createSignal(false)
  const [filter, setFilter] = createSignal("")

  const load = () =>
    foldbase
      .events(props.config(), { limit: 500, type: filter() || undefined })
      .then((rows) => (setError(undefined), setEvents(rows.toReversed())))
      .catch((e) => setError(message(e)))

  void load()

  createEffect(() => {
    if (!live()) return
    const abort = new AbortController()
    const from = events()[0]?.globalSeq ?? 0
    tail(props.config(), {
      fromGlobalSeq: from,
      type: filter() || undefined,
      signal: abort.signal,
      onEvent: (event) => setEvents((rows) => (rows.some((r) => r.globalSeq === event.globalSeq) ? rows : [event, ...rows])),
    }).catch((e) => !abort.signal.aborted && (setError(message(e)), setLive(false)))
    onCleanup(() => abort.abort())
  })

  return (
    <section>
      <Heading title="The log">Immutable facts in global order. Corrections are new events, never edits — everything else is derived from this.</Heading>
      <div class="fb-bar">
        <input class="fb-in" placeholder="stream type" value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} />
        <button class="fb-btn" onClick={load}>
          Refresh
        </button>
        <label class="fb-check">
          <input type="checkbox" checked={live()} onChange={(e) => setLive(e.currentTarget.checked)} /> live tail
        </label>
        <span class="fb-cap" style={{ margin: 0 }}>
          {events().length} events · newest first
        </span>
      </div>
      <Out text={error()} />
      <div class="fb-card">
        <table class="fb-table fb-log">
          <thead>
            <tr>
              <For each={["seq", "stream", "v", "type", "actor", "recorded", "payload"]}>{(h) => <th>{h}</th>}</For>
            </tr>
          </thead>
          <tbody>
            <For each={events()} fallback={<tr><td colSpan={7} class="fb-empty">The log is empty. Emit an event to begin.</td></tr>}>
              {(e) => (
                <tr>
                  <td>{e.globalSeq}</td>
                  <td class="fb-mono">{e.streamId}</td>
                  <td class="fb-mono">{e.version}</td>
                  <td>
                    <span class="fb-chip">{e.type}</span>
                  </td>
                  <td>{e.actor}</td>
                  <td class="fb-mono">{new Date(e.recordedAt).toLocaleTimeString()}</td>
                  <td>
                    <Json value={e.payload} />
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </section>
  )
}

function Rows(props: { rows: Record<string, unknown>[] }) {
  const columns = createMemo(() => [...new Set(props.rows.flatMap((row) => Object.keys(row)))])
  return (
    <div class="fb-card">
      <table class="fb-table">
        <thead>
          <tr>
            <For each={columns()}>{(c) => <th>{c}</th>}</For>
          </tr>
        </thead>
        <tbody>
          <For each={props.rows} fallback={<tr><td class="fb-empty">No rows.</td></tr>}>
            {(row) => (
              <tr>
                <For each={columns()}>{(c) => <td class="fb-mono">{row[c] === null || row[c] === undefined ? "—" : String(row[c])}</td>}</For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}

function ModelsView(props: View & { names: string[]; selected?: string; onSelect: (name: string) => void }) {
  const name = () => props.selected ?? props.names[0]
  const [rows, { refetch }] = createResource(name, (n) => foldbase.query(props.config(), n, { limit: 200 }))
  const [note, setNote] = createSignal<string>()
  return (
    <section>
      <Heading title="Read models">Disposable tables folded from the log. Wipe and rebuild any time — the log is the only thing that matters.</Heading>
      <div class="fb-bar">
        <select class="fb-in" value={name()} onChange={(e) => props.onSelect(e.currentTarget.value)}>
          <For each={props.names}>{(n) => <option value={n}>read_{n}</option>}</For>
        </select>
        <button class="fb-btn" onClick={() => void refetch()}>
          Refresh
        </button>
        <button
          class="fb-btn"
          disabled={!name()}
          onClick={() =>
            foldbase
              .rebuild(props.config(), name())
              .then((r) => (setNote(`rebuilt from the log — ${JSON.stringify(r)}`), refetch()))
              .catch((e) => setNote(message(e)))
          }
        >
          Rebuild from log
        </button>
      </div>
      <Out text={rows.error ? hint(rows.error) : undefined} />
      <Out text={note()} tone="ok" />
      <Show when={!props.names.length}>
        <div class="fb-out" data-tone="warn">
          No read models registered yet. Add one under "fold".
        </div>
      </Show>
      <Show when={props.names.length}>
        <Rows rows={rows.error ? [] : (rows()?.rows ?? [])} />
      </Show>
    </section>
  )
}

function QueryView(props: View & { names: string[] }) {
  const [name, setName] = createSignal("")
  const [body, setBody] = createSignal('{\n  "where": { "status": "doing" },\n  "sort": ["-updated_at"],\n  "limit": 50\n}')
  const [rows, setRows] = createSignal<Record<string, unknown>[]>([])
  const [error, setError] = createSignal<string>()
  const run = () =>
    Promise.resolve()
      .then(() => foldbase.query(props.config(), name() || props.names[0], JSON.parse(body() || "{}")))
      .then((result) => (setError(undefined), setRows(result.rows)))
      .catch((e) => setError(hint(e)))
  return (
    <section>
      <Heading title="Query">One generic, policy-gated endpoint. Row access comes from select policies — there are no per-table routes.</Heading>
      <div class="fb-grid">
        <div>
          <p class="fb-cap">POST /v1/query/:name</p>
          <div class="fb-bar">
            <select class="fb-in" value={name()} onChange={(e) => setName(e.currentTarget.value)}>
              <For each={props.names}>{(n) => <option value={n}>read_{n}</option>}</For>
            </select>
            <button class="fb-btn" data-primary onClick={run}>
              Run query
            </button>
          </div>
          <textarea class="fb-in" rows={9} value={body()} onInput={(e) => setBody(e.currentTarget.value)} />
        </div>
        <div>
          <p class="fb-cap">result · {rows().length} rows</p>
          <Out text={error()} />
          <Rows rows={rows()} />
        </div>
      </div>
    </section>
  )
}

function EmitView(props: View) {
  const [form, setForm] = createStore({ streamId: "", streamType: "", type: "", actor: props.config().uid ?? "", payload: '{\n  "owner": "alice",\n  "title": "Try foldbase"\n}' })
  const [result, setResult] = createSignal<{ text: string; tone: "ok" | "warn" | "bad" }>()
  const submit = async () => {
    try {
      const config = props.config()
      const { version } = await foldbase.streamVersion(config, form.streamId)
      const response = await foldbase.append(config, form.streamId, {
        expectedVersion: version,
        streamType: version === 0 && form.streamType ? form.streamType : undefined,
        events: [{ type: form.type, streamId: form.streamId, actor: form.actor, payload: JSON.parse(form.payload || "{}") }],
      })
      setResult(
        response.projected
          ? { tone: "ok", text: `appended ${form.type} → ${form.streamId} v${response.version}\nlog first, then folded: projected = true` }
          : {
              tone: "warn",
              text: `appended ${form.type} → ${form.streamId} v${response.version}\nthe fold failed (projected = false): the event is safe in the log, the view is stale.\nFix the rule under "fold", then rebuild.`,
            },
      )
    } catch (e) {
      setResult({ tone: "bad", text: message(e) })
    }
  }
  return (
    <section>
      <Heading title="Emit an event">Facts are immutable. The append commits to the log first; the fold runs after and can never fail the write.</Heading>
      <div class="fb-form">
        <input class="fb-in" placeholder="stream id — e.g. task-1" value={form.streamId} onInput={(e) => setForm("streamId", e.currentTarget.value)} />
        <input class="fb-in" placeholder="stream type — fixed by the first append" value={form.streamType} onInput={(e) => setForm("streamType", e.currentTarget.value)} />
        <input class="fb-in" placeholder="event type — e.g. TaskCreated" value={form.type} onInput={(e) => setForm("type", e.currentTarget.value)} />
        <input class="fb-in" placeholder="actor — required (who is recording this fact)" value={form.actor} onInput={(e) => setForm("actor", e.currentTarget.value)} />
        <textarea class="fb-in" rows={7} value={form.payload} onInput={(e) => setForm("payload", e.currentTarget.value)} />
        <div>
          <button class="fb-btn" data-primary disabled={!form.streamId || !form.type || !form.actor} onClick={submit}>
            Append event
          </button>
        </div>
        <Out text={result()?.text} tone={result()?.tone} />
      </div>
    </section>
  )
}

const SAMPLE_PROJECTION = `{
  "name": "tasks",
  "columns": { "owner": "text", "title": "text", "status": "text" },
  "on": {
    "TaskCreated": { "op": "upsert", "set": { "owner": "$.owner", "title": "$.title", "status": "todo" } },
    "TaskMoved": { "op": "upsert", "set": { "status": "$.status" } }
  }
}`

const SAMPLE_POLICY = `{ "name": "tasks", "role": "*", "using": "owner = :auth_uid" }`

function DefinitionsView(props: View & { onChange: () => void }) {
  const [projection, setProjection] = createSignal(SAMPLE_PROJECTION)
  const [policy, setPolicy] = createSignal(SAMPLE_POLICY)
  const [status, setStatus] = createSignal<{ text: string; tone: "ok" | "bad" }>()
  const save = (kind: "projection" | "policy") =>
    Promise.resolve()
      .then(() =>
        kind === "projection"
          ? foldbase.putProjection(props.config(), JSON.parse(projection()))
          : foldbase.putPolicy(props.config(), JSON.parse(policy())),
      )
      .then(() => (setStatus({ tone: "ok", text: kind === "projection" ? "projection registered — rebuilt from the log" : "policy registered" }), props.onChange()))
      .catch((e) => setStatus({ tone: "bad", text: message(e) }))
  return (
    <section>
      <Heading title="Fold rules">Rules are data, registered idempotently like a migration. Folds are declarative: upsert, inc, delete.</Heading>
      <div class="fb-grid">
        <div>
          <p class="fb-cap">PUT /v1/projections</p>
          <textarea class="fb-in" rows={13} value={projection()} onInput={(e) => setProjection(e.currentTarget.value)} />
          <div class="fb-bar" style={{ "margin-top": "10px" }}>
            <button class="fb-btn" data-primary onClick={() => save("projection")}>
              Register projection
            </button>
          </div>
        </div>
        <div>
          <p class="fb-cap">PUT /v1/policies · deny by default</p>
          <textarea class="fb-in" rows={3} value={policy()} onInput={(e) => setPolicy(e.currentTarget.value)} />
          <div class="fb-bar" style={{ "margin-top": "10px" }}>
            <button class="fb-btn" data-primary onClick={() => save("policy")}>
              Register policy
            </button>
          </div>
          <Out text={status()?.text} tone={status()?.tone} />
        </div>
      </div>
    </section>
  )
}
