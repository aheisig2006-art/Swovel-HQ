import { formatDate, localDate } from '../../shared/dates'
import { formatCents, formatPrice, lineCents } from '../../shared/money'
import { sortedLines, worksheetTotals } from '../../shared/purchasing'
import type { WorksheetLine } from '../../shared/types'

/**
 * Everything the accounting document shows. When the college's real form arrives,
 * change the layout in buildWorksheetPdf; nothing else in the app depends on it.
 */
export interface WorksheetDoc {
  shopName: string; weekStart: string; timezone: string
  status: string; draft: boolean
  suppliers: { id: string; name: string; poNumber: string }[]
  lines: Record<string, WorksheetLine>
  approvals: { label: string; approvals: number }[]
  notes: string; preparedBy: string; showExcluded: boolean
}
export const worksheetFileName = (d: WorksheetDoc) => `${d.shopName.replace(/[^\w]+/g, '-')}-purchasing-${d.weekStart}${d.draft ? '-DRAFT' : ''}.pdf`
/** Built-in PDF fonts cover Latin-1 only; swap common typographic characters rather than print gibberish. */
const plain = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/[^\x09\x0a\x20-\xff]/g, '?')

export async function buildWorksheetPdf(d: WorksheetDoc): Promise<Blob> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const pdf = new jsPDF({ unit: 'pt', format: 'letter' })
  const width = pdf.internal.pageSize.getWidth(), height = pdf.internal.pageSize.getHeight(), M = 48
  const totals = worksheetTotals(d.lines)
  const long = { month: 'long', day: 'numeric', year: 'numeric' } as const
  pdf.setProperties({ title: `${d.shopName} weekly purchasing ${d.weekStart}` })
  pdf.setTextColor(0).setFont('helvetica', 'bold').setFontSize(18).text(plain(`${d.shopName} Weekly Purchasing Worksheet`), M, 60)
  pdf.setFont('helvetica', 'normal').setFontSize(10)
  pdf.text(plain(`Week of ${formatDate(d.weekStart, long)}`), M, 78)
  pdf.text(plain(`Prepared by ${d.preparedBy} on ${formatDate(localDate(Date.now(), d.timezone), long)}`), M, 92)
  pdf.text(plain(`Status: ${d.status}`), width - M, 78, { align: 'right' })
  if (d.draft) pdf.setFont('helvetica', 'bold').text('DRAFT - NOT SUBMITTED', width - M, 92, { align: 'right' })

  let y = 110
  for (const s of d.suppliers) {
    const rows = sortedLines(d.lines).filter((l) => l.supplierId === s.id && (l.included || d.showExcluded))
    if (!rows.length) continue
    autoTable(pdf, {
      startY: y, margin: { left: M, right: M, bottom: 60 }, theme: 'grid', rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 9, textColor: 0, lineColor: 150, lineWidth: 0.5, cellPadding: 4, fillColor: 255 },
      headStyles: { fillColor: 235, textColor: 0, fontStyle: 'bold' }, footStyles: { fillColor: 255, textColor: 0, fontStyle: 'bold' }, showFoot: 'lastPage',
      columnStyles: { 1: { halign: 'right', cellWidth: 45 }, 2: { cellWidth: 60 }, 3: { halign: 'right', cellWidth: 70 }, 4: { halign: 'right', cellWidth: 75 } },
      head: [[{ content: plain(`${s.name}${s.poNumber ? `   PO: ${s.poNumber}` : ''}`), colSpan: 5, styles: { fontSize: 11, halign: 'left' } }], ['Product', 'Qty', 'Unit', 'Unit price', 'Line total']],
      body: rows.map((l) => {
        const name = plain([l.name, l.code && `(${l.code})`, l.notes && `- ${l.notes}`].filter(Boolean).join(' '))
        if (!l.included) return [{ content: `Not ordering: ${name}`, styles: { textColor: 110 } }, '-', plain(l.unit), l.priceE4 == null ? '-' : formatPrice(l.priceE4), '-']
        return [name, l.qty == null ? 'MISSING' : String(l.qty), plain(l.unit), l.priceE4 == null ? 'MISSING' : formatPrice(l.priceE4), l.qty == null || l.priceE4 == null ? 'Unknown' : formatCents(lineCents(l.priceE4, l.qty))]
      }),
      foot: [[{ content: plain(`${s.name} subtotal`), colSpan: 4, styles: { halign: 'right' } }, { content: formatCents(totals.bySupplier[s.id]?.cents ?? 0), styles: { halign: 'right' } }]],
    })
    y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18
  }
  const extra: string[] = []
  if (totals.issues.length) extra.push(`Incomplete: ${totals.issues.length} missing price or quantity ${totals.issues.length === 1 ? 'entry is' : 'entries are'} not included in the totals.`)
  extra.push(...d.approvals.map((a) => `Estimated approvals for ${a.label}: ${a.approvals}`), 'Approval estimates are informational. Accounting makes the final decision.')
  const wrapped = pdf.setFont('helvetica', 'normal').setFontSize(9).splitTextToSize(plain([...extra, d.notes && `Notes: ${d.notes}`].filter(Boolean).join('\n')), width - 2 * M) as string[]
  if (y + 30 + Math.min(wrapped.length, 20) * 12 > height - 60) { pdf.addPage(); y = 60 }
  pdf.setFont('helvetica', 'bold').setFontSize(12).text('Combined estimated total', M, y + 6).text(formatCents(totals.totalCents), width - M, y + 6, { align: 'right' })
  pdf.setFont('helvetica', 'normal').setFontSize(9)
  y += 26
  for (const line of wrapped) { if (y > height - 60) { pdf.addPage(); y = 60 } pdf.text(line, M, y); y += 12 }
  const pages = pdf.getNumberOfPages()
  for (let n = 1; n <= pages; n++) pdf.setPage(n).setFontSize(8).setTextColor(90).text(`Page ${n} of ${pages}`, width - M, height - 30, { align: 'right' })
  return pdf.output('blob')
}
