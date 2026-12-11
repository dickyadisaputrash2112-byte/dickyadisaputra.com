import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const root = new URL('../dist/', import.meta.url)
const app = new URL('memories/', root)
await rm(root, { recursive: true, force: true })
await mkdir(root, { recursive: true })
await cp(new URL('../web/dist/', import.meta.url), app, { recursive: true })
const version = createHash('sha256').update(await readFile(new URL('precache.json', app))).digest('hex').slice(0, 16)
const sw = new URL('sw.js', app)
await writeFile(sw, (await readFile(sw, 'utf8')).replaceAll('__BUILD_VERSION__', version))
await mkdir(new URL('admin/', app), { recursive: true })
await cp(new URL('index.html', app), new URL('admin/index.html', app))
await writeFile(new URL('index.html', root), '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/memories/"><title>Memories</title></head><body><a href="/memories/">Buka Memories</a></body></html>')
console.log('Static build ready in dist/memories/')
