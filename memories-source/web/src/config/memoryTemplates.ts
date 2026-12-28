import type { TemplateConfig } from './types'

/** Empat gaya sesuai brief pemilik. Rasio di sini adalah kanvas JPG akhir. */
export const MEMORY_TEMPLATES: TemplateConfig[] = [
  {
    id: 'together', label: 'Together', description: 'Landscape 3:2 · keluarga dan grup besar', enabled: true, shots: 1,
    layout: {
      width: 1800, height: 1200,
      slots: [{ x: 60, y: 60, w: 1680, h: 850 }],
      text: [
        { kind: 'names', x: 900, y: 1045, size: 84, weight: 600, font: 'serif' },
        { kind: 'date', x: 900, y: 1120, size: 30, weight: 500, letterSpacing: 7, font: 'sans' },
      ],
    },
    companion: null,
  },
  {
    id: 'happy-chaos', label: 'Happy Chaos', description: 'Photostrip 1:2 · teman-teman', enabled: true, shots: 3,
    layout: {
      width: 1080, height: 2160,
      slots: [
        { x: 60, y: 60, w: 960, h: 540 },
        { x: 60, y: 630, w: 960, h: 540 },
        { x: 60, y: 1200, w: 960, h: 540 },
      ],
      text: [
        { kind: 'names', x: 540, y: 1900, size: 78, weight: 600, font: 'serif' },
        { kind: 'date', x: 540, y: 1980, size: 28, weight: 500, letterSpacing: 6, font: 'sans' },
        { kind: 'caption', x: 540, y: 2070, size: 38, weight: 400, font: 'serif' },
      ],
    },
    companion: {
      width: 1080, height: 810,
      slots: [{ x: 60, y: 60, w: 960, h: 540 }],
      text: [
        { kind: 'names', x: 540, y: 700, size: 62, weight: 600, font: 'serif' },
        { kind: 'date', x: 540, y: 760, size: 24, weight: 500, letterSpacing: 5, font: 'sans' },
      ],
    },
  },
  {
    id: 'little-memory', label: 'A Little Memory', description: 'Editorial 4:5 · foto natural dan candid', enabled: true, shots: 2,
    layout: {
      width: 1080, height: 1350,
      slots: [{ x: 60, y: 60, w: 960, h: 460 }, { x: 60, y: 550, w: 960, h: 460 }],
      text: [
        { kind: 'names', x: 540, y: 1170, size: 74, weight: 600, font: 'serif' },
        { kind: 'date', x: 540, y: 1240, size: 26, weight: 500, letterSpacing: 6, font: 'sans' },
        { kind: 'caption', x: 540, y: 1300, size: 30, weight: 400, font: 'serif' },
      ],
    },
    companion: {
      width: 1080, height: 720,
      slots: [{ x: 60, y: 60, w: 960, h: 460 }],
      text: [
        { kind: 'names', x: 540, y: 620, size: 62, weight: 600, font: 'serif' },
        { kind: 'date', x: 540, y: 680, size: 24, weight: 500, letterSpacing: 5, font: 'sans' },
      ],
    },
  },
  {
    id: 'guest-portrait', label: 'The Guest Portrait', description: 'Portrait 4:5 · individu dan pasangan', enabled: true, shots: 1,
    layout: {
      width: 1080, height: 1350,
      slots: [{ x: 60, y: 60, w: 960, h: 1040 }],
      text: [
        { kind: 'names', x: 540, y: 1205, size: 72, weight: 600, font: 'serif' },
        { kind: 'date', x: 540, y: 1272, size: 26, weight: 500, letterSpacing: 6, font: 'sans' },
      ],
    },
    companion: null,
  },
]
