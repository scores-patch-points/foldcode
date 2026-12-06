const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/** Compact JSON as HTML with the foldbase site's token colours (key / string / number). Text is escaped first. */
export function highlight(value: unknown) {
  const text = escape(JSON.stringify(value) ?? "")
  return text.replace(
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)\b/g,
    (_, string: string | undefined, colon: string | undefined, other: string | undefined) =>
      string ? `<span class="${colon ? "k" : "s"}">${string}</span>${colon ?? ""}` : `<span class="n">${other}</span>`,
  )
}
