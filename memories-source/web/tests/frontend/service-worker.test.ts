import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

function worker() {
  const listeners: Record<string, (e: unknown) => void> = {}
  const added: string[] = []
  const removed: string[] = []
  const matches: string[] = []
  const root = 'https://dickyadisaputra.com/memories/'
  const cache = {
    add: async (u: string) => { added.push(u) },
    addAll: async (us: string[]) => { added.push(...us) },
    put: async () => undefined,
  }
  const state = { offline: false }
  runInNewContext(readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8'), {
    URL, Response,
    self: {
      location: { href: `${root}sw.js` },
      addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn },
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
    },
    caches: {
      open: async () => cache,
      keys: async () => ['ruang-offline', 'personal-site', 'memories-shell-old', 'memories-shell-__BUILD_VERSION__'],
      delete: async (name: string) => { removed.push(name) },
      match: async (url: string) => { matches.push(url); return new Response('Memories offline') },
    },
    fetch: async () => {
      if (state.offline) throw new Error('offline')
      return new Response(JSON.stringify(['assets/app.js', 'assets/font.woff2']))
    },
  })
  const dispatch = async (type: string, extra = {}) => {
    let pending: Promise<unknown> | undefined
    listeners[type]({ ...extra, waitUntil: (p: Promise<unknown>) => { pending = p } })
    await pending
  }
  return { listeners, dispatch, added, removed, matches, state, root }
}

describe('Memories service worker pada domain pribadi', () => {
  it('precache hanya memakai URL di bawah /memories/', async () => {
    const w = worker()
    await w.dispatch('install')
    expect(w.added).toEqual([w.root, `${w.root}favicon.svg`, `${w.root}assets/app.js`, `${w.root}assets/font.woff2`])
  })

  it('tidak menghapus cache Ruang Tumbuh atau situs profil', async () => {
    const w = worker()
    await w.dispatch('activate')
    expect(w.removed).toEqual(['memories-shell-old'])
  })

  it('tidak menangani halaman profil, Ruang Tumbuh, atau API eksternal', () => {
    const w = worker()
    for (const url of ['https://dickyadisaputra.com/', 'https://dickyadisaputra.com/ruang-tumbuh/', 'https://example.supabase.co/functions/v1/api']) {
      let handled = false
      w.listeners.fetch({ request: { method: 'GET', url, mode: 'navigate' }, respondWith: () => { handled = true } })
      expect(handled, url).toBe(false)
    }
  })

  it('refresh offline di admin memulihkan cangkang /memories/', async () => {
    const w = worker()
    w.state.offline = true
    let result: Promise<Response> | undefined
    w.listeners.fetch({ request: { method: 'GET', url: `${w.root}admin/`, mode: 'navigate' }, respondWith: (r: Promise<Response>) => { result = r } })
    expect(await (await result)!.text()).toBe('Memories offline')
    expect(w.matches).toEqual([w.root])
  })
})
