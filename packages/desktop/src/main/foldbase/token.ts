import { createHmac } from "node:crypto"

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url")

/** HS256 service token (`type: "service"`) as foldbase verifies it. The tenant stays per-request via X-Tenant-ID. */
export function mintServiceToken(secret: string, nowSeconds = Math.floor(Date.now() / 1000), ttlSeconds = 3600) {
  const signing = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(
    JSON.stringify({ type: "service", sub: "foldcode-desktop", iat: nowSeconds, exp: nowSeconds + ttlSeconds }),
  )}`

  return `${signing}.${createHmac("sha256", secret).update(signing).digest("base64url")}`
}
