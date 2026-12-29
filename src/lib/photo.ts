/** A Firestore document holds at most 1 MiB, so photos are resized to fit well inside it. */
const MAX_BYTES = 900_000
export async function shrinkPhoto(file: Blob): Promise<Uint8Array> {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' })
  for (const [side, quality] of [[2000, 0.8], [1800, 0.65], [1500, 0.6], [1100, 0.5]]) {
    const k = Math.min(1, side / Math.max(img.width, img.height))
    const c = document.createElement('canvas')
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', quality))
    if (out && out.size <= MAX_BYTES) return new Uint8Array(await out.arrayBuffer())
  }
  throw new Error('This photo is too large.')
}
