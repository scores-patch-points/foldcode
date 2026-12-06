import { useNavigate } from "@solidjs/router"

// Code and Browser are tools inside Foldbase. Every page of it starts with the way back, in the same breadcrumb form the Foldbase app uses.
export function CodeBreadcrumb(props: { name?: string }) {
  const navigate = useNavigate()

  return (
    <nav
      aria-label="Breadcrumb"
      data-slot="code-breadcrumb"
      style={{ "justify-content": "flex-start" }}
      class="flex h-9 shrink-0 items-center gap-1.5 self-stretch px-[calc(var(--shell-inline-inset,8px)+8px)] pt-[var(--shell-top-inset,8px)] text-[13px] text-v2-text-text-faint"
    >
      {/* Width and colors are explicit: the server connect screen styles every button as full width. */}
      <button
        type="button"
        class="rounded px-1 hover:text-v2-text-text-base hover:underline"
        style={{
          width: "auto",
          background: "none",
          border: "0",
          color: "inherit",
          padding: "0 4px",
          cursor: "pointer",
        }}
        onClick={() => navigate("/")}
      >
        Foldbase
      </button>
      <span aria-hidden="true">›</span>
      <span class="px-1 text-v2-text-text-base" aria-current="page">
        {props.name ?? "Code"}
      </span>
    </nav>
  )
}
