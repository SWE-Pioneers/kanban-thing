const MAX_WIDTH = 480
const MAX_HEIGHT = 280
const MAX_DATA_URL_LENGTH = 230_000

/**
 * Resize and compress a user-selected company logo or cover image into a compact
 * data URL suitable for private database storage (~15-45 KB).
 */
export async function compressBoardImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (PNG, JPG, or WebP).')
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Could not read that image file.'))
      el.src = objectUrl
    })

    const scale = Math.min(1, MAX_WIDTH / img.naturalWidth, MAX_HEIGHT / img.naturalHeight)
    const width = Math.max(1, Math.round(img.naturalWidth * scale))
    const height = Math.max(1, Math.round(img.naturalHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is unavailable in this browser.')

    ctx.drawImage(img, 0, 0, width, height)

    // Preserve transparency with WebP/PNG first, then fall back to JPEG if needed
    const candidates: [string, number | undefined][] = [
      ['image/webp', 0.85],
      ['image/webp', 0.65],
      ['image/png', undefined],
      ['image/jpeg', 0.8],
      ['image/jpeg', 0.6],
    ]

    for (const [mime, quality] of candidates) {
      const dataUrl = canvas.toDataURL(mime, quality)
      if (dataUrl.startsWith(`data:${mime};base64,`) && dataUrl.length <= MAX_DATA_URL_LENGTH) {
        return dataUrl
      }
    }

    throw new Error('Image is still too large after compression. Try a smaller file.')
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
