import type { Zoom } from './ReviewToolbar'
import type { SheetLabels } from './sheetMatching'

export interface PdfComparison {
  zoom: Zoom
  onZoomChange: (zoom: Zoom) => void
  initialPage?: number
  requestedPage?: number
  onPageChange: (page: number) => void
  onSheetsChange: (labels: SheetLabels | null) => void
}
