// Validasi JPEG nyata (bukan sekadar Content-Type) dan baca dimensinya dari marker SOF.

export function isJpeg(b: Uint8Array): boolean {
  return b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
}

export function jpegDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (!isJpeg(b)) return null
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++
      continue
    }
    const marker = b[i + 1]
    // marker tanpa panjang
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2
      continue
    }
    if (marker === 0xff) {
      i++
      continue
    }
    const len = (b[i + 2] << 8) | b[i + 3]
    // SOF0..SOF15 kecuali DHT(C4), JPG(C8), DAC(CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (b[i + 5] << 8) | b[i + 6]
      const width = (b[i + 7] << 8) | b[i + 8]
      return { width, height }
    }
    if (marker === 0xda) return null // SOS sebelum SOF: tidak valid
    i += 2 + len
  }
  return null
}
