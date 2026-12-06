import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { Zoom } from './ReviewToolbar'
import type { SheetLabels } from './sheetMatching'

export interface PdfComparison {
  zoom: Zoom
  onZoomChange: (zoom: Zoom) => void
  initialPage?: number
  requestedPage?: number
  onPageChange: (page: number) => void
  onDocumentChange?: (document: PDFDocumentProxy | null) => void
  overlay?: { onPage: number; page: PDFPageProxy; opacity: number }
  onSheetsChange: (labels: SheetLabels | null) => void
}
