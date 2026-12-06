import { expect, test } from "bun:test"
import { highlight } from "./json"

test("colours keys, strings and numbers", () => {
  expect(highlight({ a: "x", n: 2 })).toBe('{<span class="k">&quot;a&quot;</span>:'.replace("&quot;", '"').replace("&quot;", '"') + '<span class="s">"x"</span>,<span class="k">"n"</span>:<span class="n">2</span>}')
})

test("payload text can never inject markup", () => {
  const html = highlight({ title: "<img src=x onerror=alert(1)>" })
  expect(html).not.toContain("<img")
  expect(html).toContain("&lt;img")
})
