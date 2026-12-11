// A13: pastikan bundle frontend tidak memuat kredensial atau service role.
// Jalankan setelah build: node scripts/audit-bundle.mjs web/dist
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
const dir = process.argv[2] ?? 'web/dist'
const bad = [
  /service_role/i, /SERVICE_ROLE_KEY/, /sb_secret_/, /GOOGLE_CLIENT_SECRET/, /client_secret/i, /GOCSPX-/, /refresh_token"\s*:\s*"1\//,
  /GUEST_TOKEN_SECRET/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /googleapis\.com\/upload/,
]
const files = []
const walk = (d) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f))))
walk(dir)
let hits = 0
for (const f of files.filter((x) => /\.(js|html|css|json|map)$/.test(x))) {
  const s = readFileSync(f, 'utf8')
  for (const re of bad) if (re.test(s)) { console.log(`TEMUAN ${re} di ${f}`); hits++ }
}
console.log(hits ? `${hits} temuan` : `Bersih: ${files.length} file diperiksa, tidak ada secret/service role/endpoint upload Drive di bundle.`)
process.exit(hits ? 1 : 0)
