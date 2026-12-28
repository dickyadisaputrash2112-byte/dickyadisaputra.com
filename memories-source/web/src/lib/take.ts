import type { FilterId, LayoutSpec, PaletteConfig, PublicEventConfig, TemplateConfig } from '../config/types'
import type { AssetKind, LocalAsset, LocalTake, PBDatabase, SessionRecord } from '../queue/db'
import type { ArchiveQueue } from '../queue/engine'
import { exportJpeg, renderLayout, RENDER_VERSION, sha256Hex } from '../render/compose'
import { randomSeed } from '../render/filters'
import { activeOptions } from '../config/defaults'

export interface TakeChoice {
  template: TemplateConfig
  filterId: FilterId
  palette: PaletteConfig
}

/** Pilihan lama mengikuti opsi dan warna terbaru, termasuk kunci palet admin. */
export function resolveTakeChoice(config: PublicEventConfig, choice: TakeChoice | null): TakeChoice {
  const options = activeOptions(config)
  return {
    template: options.templates.find((t) => t.id === choice?.template.id)
      ?? options.templates.find((t) => t.id === config.defaults.templateId) ?? options.templates[0],
    filterId: (options.filters.find((f) => f.id === choice?.filterId)
      ?? options.filters.find((f) => f.id === config.defaults.filterId) ?? options.filters[0]).id,
    palette: options.palettes.find((p) => p.id === choice?.palette.id)
      ?? options.palettes.find((p) => p.id === config.defaults.paletteId) ?? options.palettes[0],
  }
}

export interface RenderedAsset {
  asset: LocalAsset
  blob: Blob
}

/**
 * Satu "pengambilan" (take). Setiap jepretan yang berhasil langsung dirender
 * menjadi JPG arsip, dipersistenkan, dan diantrekan. Sumber frame mentah hanya
 * disimpan di memori sampai komposisi selesai dibuat.
 */
export class TakeController {
  readonly take: LocalTake
  private sources: CanvasImageSource[] = []
  private db: PBDatabase
  private queue: ArchiveQueue
  private session: SessionRecord
  private cfg: PublicEventConfig
  private choice: TakeChoice

  private constructor(db: PBDatabase, queue: ArchiveQueue, session: SessionRecord, choice: TakeChoice, take: LocalTake) {
    this.db = db
    this.queue = queue
    this.session = session
    this.cfg = session.configSnapshot
    this.choice = choice
    this.take = take
  }

  static async start(db: PBDatabase, queue: ArchiveQueue, session: SessionRecord, choice: TakeChoice) {
    const take: LocalTake = {
      takeId: crypto.randomUUID(),
      sessionId: session.sessionId,
      templateId: choice.template.id,
      filterId: choice.filterId,
      paletteId: choice.palette.id,
      createdAt: new Date().toISOString(),
      shotAssetIds: [],
      finalAssetId: null,
      state: 'capturing',
    }
    await db.put('takes', take)
    return new TakeController(db, queue, session, choice, take)
  }

  get slotSize() {
    const s = this.choice.template.layout.slots[0]
    return { w: s.w, h: s.h }
  }

  get shotsDone() {
    return this.take.shotAssetIds.length
  }

  get isSingle() {
    return this.choice.template.shots === 1
  }

  private async build(kind: AssetKind, layout: LayoutSpec, sources: CanvasImageSource[], shotIndex: number | null, sourceAssetIds: string[]): Promise<RenderedAsset> {
    const grainSeed = randomSeed()
    const canvas = renderLayout({
      layout,
      sources,
      filter: this.choice.filterId,
      grainSeed,
      palette: this.choice.palette,
      identity: this.cfg.identity,
    })
    // Blob dikunci di sini. Semua penggunaan berikutnya memakai objek Blob ini.
    const { blob } = await exportJpeg(canvas, this.cfg.export)
    const asset: LocalAsset = {
      assetId: crypto.randomUUID(),
      sessionId: this.session.sessionId,
      takeId: this.take.takeId,
      kind,
      shotIndex,
      sourceAssetIds,
      templateId: this.choice.template.id,
      filterId: this.choice.filterId,
      paletteId: this.choice.palette.id,
      renderVersion: RENDER_VERSION,
      grainSeed,
      width: layout.width,
      height: layout.height,
      byteSize: blob.size,
      sha256: await sha256Hex(blob),
      configVersion: this.cfg.configVersion,
      createdAt: new Date().toISOString(),
      blob,
      status: 'rendered',
      attempts: 0,
      roundAttempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      savedAt: null,
    }
    // Lempar LocalPersistError jika IndexedDB gagal -> UI menghentikan jepretan.
    await this.queue.enqueue(asset)
    return { asset, blob }
  }

  /** Simpan satu jepretan. Untuk single, hasilnya sekaligus hasil lengkap. */
  async recordShot(source: HTMLCanvasElement): Promise<RenderedAsset> {
    const idx = this.take.shotAssetIds.length
    const t = this.choice.template
    let r: RenderedAsset
    if (this.isSingle) {
      r = await this.build('single_final', t.layout, [source], 0, [])
      this.take.finalAssetId = r.asset.assetId
      this.take.state = 'complete'
    } else {
      if (!t.companion) throw new Error('Template beberapa foto memerlukan bingkai pendamping')
      r = await this.build('individual_shot', t.companion, [source], idx, [])
      this.sources.push(source)
    }
    this.take.shotAssetIds.push(r.asset.assetId)
    await this.db.put('takes', this.take)
    return r
  }

  /** Komposisi dibuat hanya jika semua slot terisi (PRD A05). */
  async compose(): Promise<RenderedAsset> {
    const t = this.choice.template
    if (this.sources.length !== t.shots) throw new Error('Slot belum lengkap')
    // Sumber frame asli (belum difilter, tanpa bingkai) -> filter sekali di jalur ini.
    const r = await this.build('composition', t.layout, this.sources, null, [...this.take.shotAssetIds])
    this.take.finalAssetId = r.asset.assetId
    this.take.state = 'complete'
    await this.db.put('takes', this.take)
    this.sources = [] // sumber sementara dibersihkan setelah JPG aman di antrean
    return r
  }

  async cancel(): Promise<void> {
    this.take.state = 'cancelled'
    this.sources = []
    await this.db.put('takes', this.take)
  }
}
