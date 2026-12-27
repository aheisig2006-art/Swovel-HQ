/**
 * Money never touches floating point. Prices are integers in ten-thousandths of a dollar
 * (supports sub-cent unit prices), quantities are scaled to thousandths, and every line
 * is rounded half-up to whole cents once.
 */
export function lineCents(priceE4: number, qty: number): number {
  const qtyE3 = Math.round(qty * 1000)
  return Math.floor((priceE4 * qtyE3 + 50_000) / 100_000)
}
/** "$1,234.5" to 12345000. Returns null for anything that is not a plain non-negative price. */
export function parsePrice(input: string): number | null {
  const s = input.replace(/[$,\s]/g, '')
  const m = /^(\d{0,9})(?:\.(\d{0,4}))?$/.exec(s)
  if (!m || (!m[1] && !m[2])) return null
  return Number(m[1] || 0) * 10_000 + Number((m[2] ?? '').padEnd(4, '0'))
}
export function priceToInput(priceE4: number | null): string {
  if (priceE4 == null) return ''
  const frac = String(priceE4 % 10_000).padStart(4, '0').replace(/0{1,2}$/, '')
  return `${Math.floor(priceE4 / 10_000)}.${frac}`
}
export function formatPrice(priceE4: number | null): string {
  if (priceE4 == null) return 'No price'
  const [whole, frac] = priceToInput(priceE4).split('.')
  return `$${Number(whole).toLocaleString('en-US')}.${frac}`
}
export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`
}
/** Accepts up to three decimals. Returns null when blank or invalid. */
export function parseQty(input: string): number | null {
  const s = input.trim()
  return /^(\d{1,6}(\.\d{0,3})?|\.\d{1,3})$/.test(s) ? Number(s) : null
}
/** Removes binary noise from decimal stock arithmetic (0.1 + 0.2). */
export const roundQty = (n: number) => Math.round(n * 1000) / 1000
