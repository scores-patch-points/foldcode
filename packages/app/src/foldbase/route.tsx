import "./eodb.css"
import "./foldbase.css"
import { useNavigate } from "@solidjs/router"
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { createStore } from "solid-js/store"
import { usePlatform } from "@/runtime/platform/platform"
import { defaultConfig, FoldbaseError, foldbase, tail, useRelay, type FoldbaseConfig, type StoredEvent } from "./client"
import { icon } from "./icons"
import { highlight } from "./json"

// The shell below is the EODB Foldbase app's own: same DOM, same class names, same CSS (eodb.css is extracted from it),
// so the two look and behave alike. foldbase.css holds only what is specific to this screen.

const STORAGE_KEY = "foldbase.connection"

type Stage = "log" | "emit" | "fold" | "models" | "query" | "connect"

const TITLES: Record<Stage, string> = {
  log: "Home",
  emit: "Emit event",
  fold: "Fold rules",
  models: "Read models",
  query: "Query",
  connect: "Settings",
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
    ? `${error.message}\n\nFoldbase is deny-by-default: register a select policy for this read model under Fold rules.`
    : message(error)

function Icon(props: { name: string }) {
  const holder = document.createElement("span")
  holder.innerHTML = icon(props.name)

  return (holder.firstElementChild ?? document.createTextNode("")) as Node as JSX.Element
}

function Mark() {
  // The brand mark, as the EODB app draws it: one for each theme, CSS shows the matching one.
  return (
    <>
      <svg class="mk mk-l" viewBox="0 0 64 64" aria-hidden="true">
        <polygon points="22.4,39.6 41.6,39.6 41.6,58.8 22.4,58.8" fill="#111113" />
        <polygon points="8,39.6 22.4,39.6 22.4,25.2 8,25.2" fill="#111113" opacity="0.55" />
        <polygon points="41.6,39.6 22.4,25.2 36.8,6 56,20.4" fill="#6d28d9" />
        <polygon points="22.4,39.6 41.6,39.6 22.4,25.2" fill="#d9d4e8" />
      </svg>
      <svg class="mk mk-d" viewBox="0 0 64 64" aria-hidden="true">
        <polygon points="22.4,39.6 41.6,39.6 41.6,58.8 22.4,58.8" fill="#ecebf0" />
        <polygon points="8,39.6 22.4,39.6 22.4,25.2 8,25.2" fill="#ecebf0" opacity="0.55" />
        <polygon points="41.6,39.6 22.4,25.2 36.8,6 56,20.4" fill="#a78bfa" />
        <polygon points="22.4,39.6 41.6,39.6 22.4,25.2" fill="#3a3550" />
      </svg>
    </>
  )
}

function Nav(props: {
  on?: boolean
  icon: string
  label: string
  n?: number | string
  sub?: boolean
  stat?: JSX.Element
  onClick: () => void
}) {
  return (
    <div class="it ni" classList={{ on: props.on, sub: props.sub }} onClick={props.onClick}>
      <Icon name={props.icon} />
      <span class="lb">{props.label}</span>
      <Show when={props.n !== undefined}>
        <span class="n">{props.n}</span>
      </Show>
      {props.stat}
    </div>
  )
}

function Block(props: {
  id: string
  name: string
  shut: Record<string, boolean>
  toggle: (id: string) => void
  children: JSX.Element
  head?: JSX.Element
}) {
  return (
    <div class="nblock" classList={{ shut: props.shut[props.id] }} data-sec={props.id}>
      <button
        class="ncarb"
        aria-label={`${props.shut[props.id] ? "Show" : "Hide"} ${props.name}`}
        aria-expanded={!props.shut[props.id]}
        onClick={() => props.toggle(props.id)}
      >
        <Icon name="caret-down" />
      </button>
      {props.head ?? (
        <div class="nsec" onClick={() => props.toggle(props.id)}>
          {props.name}
        </div>
      )}
      {props.children}
    </div>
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
  const [menu, setMenu] = createSignal(false)
  const [shut, setShut] = createStore<Record<string, boolean>>({})
  const plain = () => ({ ...config })

  createEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(plain())))

  const [health] = createResource(
    () => [config.url, nonce()] as const,
    () => foldbase.health(plain()),
  )
  const names = () => (health.error ? [] : (health()?.projections ?? []))
  const state = () => (health.loading ? "wait" : health.error ? "off" : "on")

  const go = (next: Stage, picked?: string) => {
    setMenu(false)
    setModel(picked)
    setStage(next)
  }

  // "Search": the one thing worth searching here is the log, so land on it with the search field ready.
  const jump = () => {
    go("log")
    setTimeout(() => document.getElementById("fb-search")?.focus(), 0)
  }

  onMount(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        jump()
      }
    }
    const close = () => setMenu(false)
    window.addEventListener("keydown", key)
    window.addEventListener("click", close)
    onCleanup(() => {
      window.removeEventListener("keydown", key)
      window.removeEventListener("click", close)
    })
  })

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

  const field = (label: string, key: keyof FoldbaseConfig, placeholder: string, type = "text"): JSX.Element => (
    <label class="fb-field">
      <span class="note">{label}</span>
      <input
        type={type}
        placeholder={placeholder}
        value={config[key] ?? ""}
        onInput={(e) =>
          setConfig(key, (e.currentTarget.value || (key === "url" || key === "tenant" ? "" : undefined)) as never)
        }
      />
    </label>
  )

  const toggleSection = (id: string) => setShut(id, !shut[id])
  const label = () => config.tenant || "Foldbase"

  return (
    <div class="fb">
      <div class="app">
        <aside id="side" class="nav">
          <div class="brand sw">
            <button class="swbtn" title="Switch tenant" onClick={() => go("connect")}>
              <span class="logo">
                <Mark />
              </span>
              <span class="nm">{label()}</span>
              <span class="chev">
                <Icon name="caret-down" />
              </span>
            </button>
            <button class="topbtn" aria-label="Search" onClick={jump}>
              <Icon name="magnifying-glass" />
            </button>
            <button class="avatar" title="Settings" aria-label="Settings" onClick={() => go("connect")}>
              {(config.uid ?? "").charAt(0).toUpperCase() || <Icon name="user" />}
            </button>
          </div>
          <button class="searchbox" onClick={jump}>
            <Icon name="magnifying-glass" />
            <span>Search the log</span>
            <kbd>{navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K"}</kbd>
          </button>
          <div class="newwrap">
            <button
              class="newbtn"
              onClick={(e) => {
                e.stopPropagation()
                setMenu((open) => !open)
              }}
            >
              <Icon name="plus" /> New <Icon name="caret-down" />
            </button>
            <div class="menu" classList={{ on: menu() }} onClick={(e) => e.stopPropagation()}>
              <div class="mi" onClick={() => go("emit")}>
                <Icon name="note-pencil" />
                <span>Event</span>
              </div>
              <div class="mi" onClick={() => go("fold")}>
                <Icon name="database" />
                <span>Read model</span>
              </div>
              <div class="mi" onClick={() => go("query")}>
                <Icon name="code" />
                <span>Query</span>
              </div>
            </div>
          </div>
          <div class="navscroll">
            <Nav on={stage() === "log"} icon="house" label="Home" onClick={() => go("log")} />
            <Block
              id="data"
              name="Data"
              shut={shut}
              toggle={toggleSection}
              head={
                <div class="nsec nhead">
                  <button
                    class="nsecgo"
                    classList={{ on: stage() === "models" }}
                    onClick={() => go("models", names()[0])}
                  >
                    Read models
                  </button>
                  <button class="nsecadd" aria-label="New read model" onClick={() => go("fold")}>
                    <Icon name="plus" />
                  </button>
                </div>
              }
            >
              <For each={names()}>
                {(name) => (
                  <Nav
                    sub
                    on={stage() === "models" && model() === name}
                    icon="database"
                    label={name}
                    onClick={() => go("models", name)}
                  />
                )}
              </For>
            </Block>
            <Block id="tools" name="Tools" shut={shut} toggle={toggleSection}>
              <Nav on={stage() === "emit"} icon="note-pencil" label="Emit event" onClick={() => go("emit")} />
              <Nav on={stage() === "fold"} icon="git-branch" label="Fold rules" onClick={() => go("fold")} />
              <Nav on={stage() === "query"} icon="code" label="Query" onClick={() => go("query")} />
              <Nav icon="chat-circle-text" label="Code" onClick={() => navigate("/code")} />
            </Block>
          </div>
          <div class="side-foot">
            <Nav
              on={stage() === "connect"}
              icon="broadcast"
              label="Instance"
              onClick={() => go("connect")}
              stat={
                <span class="stat" classList={{ off: state() !== "on" }}>
                  {state() === "on" ? "Connected" : state() === "wait" ? "Connecting" : "Offline"}
                </span>
              }
            />
            <Nav on={stage() === "connect"} icon="sliders-horizontal" label="Settings" onClick={() => go("connect")} />
          </div>
        </aside>

        <section class="main" id="main">
          <div class="topwrap">
            <nav class="bcrumbs shallow" aria-label="Breadcrumb">
              <button class="bc" onClick={() => go("log")}>
                {label()}
              </button>
              <span class="sep">
                <Icon name="caret-right" />
              </span>
              <button class="bc on">{TITLES[stage()]}</button>
            </nav>
          </div>
          <div class="content">
            <Show when={state() === "off" && stage() !== "connect"}>
              <div class="fb-out" data-tone="bad" role="alert">
                {`No foldbase answering at ${config.url}\n${message(health.error)}\nOpen Settings to point this at one.`}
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
              <ModelsView config={plain} names={names()} selected={model()} onSelect={(name) => setModel(name)} />
            </Show>
            <Show when={stage() === "query"}>
              <QueryView config={plain} names={names()} />
            </Show>
            <Show when={stage() === "connect"}>
              <section>
                <h1>Settings</h1>
                <p class="sub">Which foldbase this talks to, as which tenant, and who its policies see you as.</p>
                <div class="fb-form">
                  {field("Instance", "url", "http://localhost:3001")}
                  {field("Tenant", "tenant", "demo")}
                  {field("Service token (optional)", "token", "", "password")}
                  {field("View as (X-Auth-Uid)", "uid", "alice")}
                  {field("Role (X-Auth-Role)", "role", "*")}
                  <div class="fb-row">
                    <button class="b p" onClick={() => setNonce((n) => n + 1)}>
                      Connect
                    </button>
                    <Show when={platform.foldbase && instance()}>
                      {(status) => (
                        <button class="b" disabled={!status().available && !status().running} onClick={toggleInstance}>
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
                    <div class="fb-out">
                      The foldbase binary is not bundled in this build. Run `bun run foldbase:build` in
                      packages/desktop.
                    </div>
                  </Show>
                </div>
              </section>
            </Show>
          </div>
        </section>
      </div>
    </div>
  )
}

type View = { config: () => FoldbaseConfig }

function Out(props: { text?: string; tone?: "ok" | "warn" | "bad" }) {
  return (
    <Show when={props.text}>
      <pre
        class="fb-out"
        data-tone={props.tone ?? "bad"}
        role={props.tone === "bad" || !props.tone ? "alert" : undefined}
      >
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
  const [kind, setKind] = createSignal("")
  const [search, setSearch] = createSignal("")

  const load = () =>
    foldbase
      .events(props.config(), { limit: 500 })
      .then((rows) => (setError(undefined), setEvents(rows.toReversed())))
      .catch((e) => setError(message(e)))

  void load()

  // Like the EODB home: one chip per kind (here, per stream type), and "All".
  const kinds = createMemo(() => [
    ...new Set(
      events()
        .map((e) => e.streamType)
        .filter(Boolean),
    ),
  ])
  const shown = createMemo(() => {
    const needle = search().trim().toLowerCase()
    return events().filter(
      (e) =>
        (!kind() || e.streamType === kind()) &&
        (!needle ||
          `${e.streamId} ${e.type} ${e.actor ?? ""} ${JSON.stringify(e.payload)}`.toLowerCase().includes(needle)),
    )
  })

  createEffect(() => {
    if (!live()) return
    const abort = new AbortController()
    const from = events()[0]?.globalSeq ?? 0
    tail(props.config(), {
      fromGlobalSeq: from,
      signal: abort.signal,
      onEvent: (event) =>
        setEvents((rows) => (rows.some((r) => r.globalSeq === event.globalSeq) ? rows : [event, ...rows])),
    }).catch((e) => !abort.signal.aborted && (setError(message(e)), setLive(false)))
    onCleanup(() => abort.abort())
  })

  return (
    <section>
      <h1>Home</h1>
      <p class="sub">
        The log: immutable facts in global order. Corrections are new events, never edits — everything else is derived
        from this.
      </p>
      <div class="chips">
        <button class="chipb" classList={{ on: !kind() }} aria-pressed={!kind()} onClick={() => setKind("")}>
          All
        </button>
        <For each={kinds()}>
          {(k) => (
            <button
              class="chipb"
              classList={{ on: kind() === k }}
              aria-pressed={kind() === k}
              onClick={() => setKind(k)}
            >
              {k}
            </button>
          )}
        </For>
        <input
          id="fb-search"
          class="fb-search"
          placeholder="Search the log"
          value={search()}
          onInput={(e) => setSearch(e.currentTarget.value)}
        />
        <button class="b g" onClick={load}>
          <Icon name="arrow-clockwise" /> Refresh
        </button>
        <label class="fb-check">
          <input type="checkbox" checked={live()} onChange={(e) => setLive(e.currentTarget.checked)} /> live
        </label>
      </div>
      <Out text={error()} />
      <Show
        when={shown().length}
        fallback={
          <div class="empty">
            <p>Nothing in the log yet.</p>
          </div>
        }
      >
        <div class="wrap">
          <table>
            <thead>
              <tr>
                <For each={["seq", "stream", "v", "type", "actor", "recorded", "payload"]}>{(h) => <th>{h}</th>}</For>
              </tr>
            </thead>
            <tbody>
              <For each={shown()}>
                {(e) => (
                  <tr>
                    <td>{e.globalSeq}</td>
                    <td class="fb-mono">{e.streamId}</td>
                    <td class="fb-mono">{e.version}</td>
                    <td>
                      <span class="chip c-ok">{e.type}</span>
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
      </Show>
    </section>
  )
}

function Rows(props: { rows: Record<string, unknown>[] }) {
  const columns = createMemo(() => [...new Set(props.rows.flatMap((row) => Object.keys(row)))])
  return (
    <Show
      when={props.rows.length}
      fallback={
        <div class="empty">
          <p>No rows.</p>
        </div>
      }
    >
      <div class="wrap">
        <table>
          <thead>
            <tr>
              <For each={columns()}>{(c) => <th>{c}</th>}</For>
            </tr>
          </thead>
          <tbody>
            <For each={props.rows}>
              {(row) => (
                <tr>
                  <For each={columns()}>
                    {(c) => <td class="fb-mono">{row[c] === null || row[c] === undefined ? "—" : String(row[c])}</td>}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </Show>
  )
}

function ModelsView(props: View & { names: string[]; selected?: string; onSelect: (name: string) => void }) {
  const name = () => props.selected ?? props.names[0]
  const [rows, { refetch }] = createResource(name, (n) => foldbase.query(props.config(), n, { limit: 200 }))
  const [note, setNote] = createSignal<string>()
  return (
    <section>
      <h1>{name() ?? "Read models"}</h1>
      <p class="sub">
        A disposable table folded from the log. Wipe and rebuild it any time — the log is the only thing that matters.
      </p>
      <div class="chips">
        <Show when={props.names.length > 1}>
          <select value={name()} onChange={(e) => props.onSelect(e.currentTarget.value)}>
            <For each={props.names}>{(n) => <option value={n}>{n}</option>}</For>
          </select>
        </Show>
        <button class="b" onClick={() => void refetch()}>
          <Icon name="arrow-clockwise" /> Refresh
        </button>
        <button
          class="b"
          disabled={!name()}
          onClick={() =>
            foldbase
              .rebuild(props.config(), name())
              .then((r) => (setNote(`Rebuilt from the log — ${JSON.stringify(r)}`), refetch()))
              .catch((e) => setNote(message(e)))
          }
        >
          Rebuild from log
        </button>
      </div>
      <Out text={rows.error ? hint(rows.error) : undefined} />
      <Out text={note()} tone="ok" />
      <Show
        when={props.names.length}
        fallback={
          <div class="empty">
            <p>No read models yet.</p>
          </div>
        }
      >
        <Rows rows={rows.error ? [] : (rows()?.rows ?? [])} />
      </Show>
    </section>
  )
}

function QueryView(props: View & { names: string[] }) {
  const [name, setName] = createSignal("")
  const [body, setBody] = createSignal(
    '{\n  "where": { "status": "doing" },\n  "sort": ["-updated_at"],\n  "limit": 50\n}',
  )
  const [rows, setRows] = createSignal<Record<string, unknown>[]>([])
  const [error, setError] = createSignal<string>()
  const run = () =>
    Promise.resolve()
      .then(() => foldbase.query(props.config(), name() || props.names[0], JSON.parse(body() || "{}")))
      .then((result) => (setError(undefined), setRows(result.rows)))
      .catch((e) => setError(hint(e)))
  return (
    <section>
      <h1>Query</h1>
      <p class="sub">
        One generic, policy-gated endpoint, POST /v1/query/:name. Row access comes from select policies — there are no
        per-table routes.
      </p>
      <div class="chips">
        <select value={name()} onChange={(e) => setName(e.currentTarget.value)}>
          <For each={props.names}>{(n) => <option value={n}>{n}</option>}</For>
        </select>
        <button class="b p" onClick={run}>
          Run query
        </button>
      </div>
      <textarea class="fb-code" rows={8} value={body()} onInput={(e) => setBody(e.currentTarget.value)} />
      <Out text={error()} />
      <Rows rows={rows()} />
    </section>
  )
}

function EmitView(props: View) {
  const [form, setForm] = createStore({
    streamId: "",
    streamType: "",
    type: "",
    actor: props.config().uid ?? "",
    payload: '{\n  "owner": "alice",\n  "title": "Try foldbase"\n}',
  })
  const [result, setResult] = createSignal<{ text: string; tone: "ok" | "warn" | "bad" }>()
  const submit = async () => {
    try {
      const config = props.config()
      const { version } = await foldbase.streamVersion(config, form.streamId)
      const response = await foldbase.append(config, form.streamId, {
        expectedVersion: version,
        streamType: version === 0 && form.streamType ? form.streamType : undefined,
        events: [
          { type: form.type, streamId: form.streamId, actor: form.actor, payload: JSON.parse(form.payload || "{}") },
        ],
      })
      setResult(
        response.projected
          ? {
              tone: "ok",
              text: `Appended ${form.type} → ${form.streamId} v${response.version}\nLog first, then folded: projected = true`,
            }
          : {
              tone: "warn",
              text: `Appended ${form.type} → ${form.streamId} v${response.version}\nThe fold failed (projected = false): the event is safe in the log, the view is stale.\nFix the rule under Fold rules, then rebuild.`,
            },
      )
    } catch (e) {
      setResult({ tone: "bad", text: message(e) })
    }
  }
  return (
    <section>
      <h1>Emit event</h1>
      <p class="sub">
        Facts are immutable. The append commits to the log first; the fold runs after and can never fail the write.
      </p>
      <div class="fb-form">
        <input
          placeholder="Stream id — e.g. task-1"
          value={form.streamId}
          onInput={(e) => setForm("streamId", e.currentTarget.value)}
        />
        <input
          placeholder="Stream type — fixed by the first append"
          value={form.streamType}
          onInput={(e) => setForm("streamType", e.currentTarget.value)}
        />
        <input
          placeholder="Event type — e.g. TaskCreated"
          value={form.type}
          onInput={(e) => setForm("type", e.currentTarget.value)}
        />
        <input
          placeholder="Actor — required (who is recording this fact)"
          value={form.actor}
          onInput={(e) => setForm("actor", e.currentTarget.value)}
        />
        <textarea
          class="fb-code"
          rows={7}
          value={form.payload}
          onInput={(e) => setForm("payload", e.currentTarget.value)}
        />
        <div>
          <button class="b p" disabled={!form.streamId || !form.type || !form.actor} onClick={submit}>
            <Icon name="plus" /> Append event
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
      .then(
        () => (
          setStatus({
            tone: "ok",
            text: kind === "projection" ? "Projection registered — rebuilt from the log" : "Policy registered",
          }),
          props.onChange()
        ),
      )
      .catch((e) => setStatus({ tone: "bad", text: message(e) }))
  return (
    <section>
      <h1>Fold rules</h1>
      <p class="sub">
        Rules are data, registered idempotently like a migration. Folds are declarative: upsert, inc, delete.
      </p>
      <div class="fb-form">
        <p class="note">PUT /v1/projections</p>
        <textarea
          class="fb-code"
          rows={12}
          value={projection()}
          onInput={(e) => setProjection(e.currentTarget.value)}
        />
        <div>
          <button class="b p" onClick={() => save("projection")}>
            Register projection
          </button>
        </div>
        <p class="note">PUT /v1/policies — deny by default</p>
        <textarea class="fb-code" rows={3} value={policy()} onInput={(e) => setPolicy(e.currentTarget.value)} />
        <div>
          <button class="b p" onClick={() => save("policy")}>
            Register policy
          </button>
        </div>
        <Out text={status()?.text} tone={status()?.tone} />
      </div>
    </section>
  )
}
