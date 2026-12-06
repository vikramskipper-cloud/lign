import {
  concatTransformationMatrix,
  degrees,
  EncryptedPDFError,
  LineCapStyle,
  PDFDocument,
  PDFName,
  PDFHexString,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  StandardFonts,
  type PDFPage,
} from 'pdf-lib'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import {
  fetchVersionAnnotations,
  type PointPosition,
} from '@/features/annotations/queries'
import { computeNumbering } from '@/features/annotations/numbering'
import {
  fetchAnnotationComments,
  type CommentRow,
} from '@/features/comments/queries'
import {
  isRenderablePosition,
  markColour,
  type MarkPosition,
  type ReviewContext,
} from './model'

const ink = rgb(0.1, 0.09, 0.08)
const white = rgb(1, 1, 1)

export async function exportReviewPdf(
  pdf: PDFDocumentProxy,
  review: ReviewContext,
  options: { includeInternal?: boolean; keepSize?: boolean } = {},
) {
  const includeInternal = Boolean(
    review.canExportInternal && options.includeInternal,
  )
  const visible = await fetchVersionAnnotations(review.versionId)
  const annotations = visible.filter(
    (mark) => includeInternal || mark.audience === 'shared',
  )
  const numbering = computeNumbering(annotations)
  const marks = annotations
    .flatMap((mark) => {
      const { anchor_kind: anchor, page_number: page, position } = mark
      if (
        mark.version_file_id !== review.versionFileId ||
        mark.status === 'archived' ||
        !page ||
        page < 1 ||
        page > pdf.numPages ||
        !['page_point', 'page_region'].includes(anchor) ||
        !isRenderablePosition(position, anchor === 'page_region')
      )
        return []
      return [
        {
          id: mark.id,
          page,
          position,
          number: numbering.numberFor(mark.id)!,
          status: mark.status,
          audience: mark.audience,
        },
      ]
    })
    .sort((a, b) => a.page - b.page || a.number - b.number)
  if (!marks.length)
    throw new Error(
      includeInternal
        ? 'This PDF has no saved markups.'
        : 'This PDF has no shared notes to download.',
    )
  const [bytes, visibleComments] = await Promise.all([
    pdf.getData(),
    fetchAnnotationComments(marks.map((mark) => mark.id)),
  ])
  const comments = visibleComments.filter(
    (comment) => includeInternal || comment.audience === 'shared',
  )
  const document = await PDFDocument.load(bytes).catch((error: unknown) => {
    if (error instanceof EncryptedPDFError) {
      throw new Error('Marked-up download requires an unencrypted PDF.')
    }
    throw error
  })
  const font = await document.embedFont(StandardFonts.Helvetica)
  const bold = await document.embedFont(StandardFonts.HelveticaBold)
  const supported = new Set(font.getCharacterSet())
  const context = window.document.createElement('canvas').getContext('2d')
  if (!context)
    throw new Error('This browser could not prepare the review notes.')
  const size = 11
  const lineHeight = 16
  const padding = 24
  const marginWidth = 320
  const isEncodable = (text: string) =>
    [...text].every((character) => supported.has(character.codePointAt(0)!))
  const measure = (text: string) => {
    context.font = `${size}px sans-serif`
    return isEncodable(text)
      ? font.widthOfTextAtSize(text, size)
      : context.measureText(text).width
  }
  const drawNoteLine = async (
    page: PDFPage,
    text: string,
    x: number,
    y: number,
  ) => {
    if (!text) return
    if (isEncodable(text)) {
      page.drawText(text, { font, size, x, y, color: ink })
      return
    }
    // Preserve scripts and symbols outside the standard PDF font.
    const width = Math.ceil(measure(text)) + 5
    const canvas = context.canvas
    canvas.width = width * 3
    canvas.height = 18 * 3
    context.scale(3, 3)
    context.font = `${size}px sans-serif`
    context.fillStyle = '#1A1916'
    context.fillText(text, 1, 13)
    const image = await document.embedPng(canvas.toDataURL('image/png'))
    page.drawImage(image, { x, y: y - 5, width, height: 18 })
  }
  const replies = new Map<string, CommentRow[]>()
  const roots = new Map<string, CommentRow[]>()
  for (const comment of comments) {
    const key = comment.parent_comment_id ?? comment.target_annotation_id
    if (!key) continue
    const group = comment.parent_comment_id ? replies : roots
    const thread = group.get(key) ?? []
    thread.push(comment)
    group.set(key, thread)
  }

  const byPage = new Map<number, typeof marks>()
  for (const mark of marks) {
    const sheet = byPage.get(mark.page) ?? []
    sheet.push(mark)
    byPage.set(mark.page, sheet)
  }
  for (const [number, sheet] of byPage) {
    const page = document.getPage(number - 1)
    const view = (await pdf.getPage(number)).getViewport({ scale: 1 })
    const notes = sheet.map((mark) => {
      const thread = roots.get(mark.id) ?? []
      const resolved =
        mark.status === 'resolved' ||
        (thread.length > 0 && thread.every((comment) => comment.resolved_at))
      const heading = `#${mark.number}${resolved ? '  |  Resolved' : ''}${mark.audience === 'internal' ? '  |  Internal' : ''}`
      const entries = thread.flatMap((root) =>
        [root, ...(replies.get(root.id) ?? [])].map((comment) => ({
          x: comment === root ? 0 : 14,
          body: `${comment.author?.display_name ?? 'Project participant'}${comment.audience === 'internal' ? ' (Internal)' : ''}: ${comment.body}`,
        })),
      )
      if (entries.length === 0) entries.push({ x: 0, body: 'No visible note.' })
      return { mark, heading, entries }
    })
    if (options.keepSize) {
      for (const { mark, heading, entries } of notes) {
        const rect = drawMark(page, view, mark.position, mark.number, bold)
        const comment = document.context.obj({
          Type: 'Annot',
          Subtype: 'Text',
          Rect: rect,
          Name: 'Comment',
          T: PDFHexString.fromText('LIGN'),
          Subj: PDFHexString.fromText(heading),
          Contents: PDFHexString.fromText(
            entries.map(({ x, body }) => (x ? '  ' : '') + body).join('\n'),
          ),
        })
        page.node.addAnnot(document.context.register(comment))
      }
      continue
    }
    const marginNotes = notes.map(({ mark, heading, entries }) => ({
      mark,
      heading,
      paragraphs: entries.map(({ x, body }) => ({
        x,
        lines: wrapLines(body, marginWidth - padding * 2 - x, measure),
      })),
    }))
    const notesHeight = marginNotes.reduce(
      (height, { paragraphs }) =>
        height +
        34 +
        paragraphs.reduce(
          (sum, { lines }) => sum + lineHeight * lines.length + 6,
          0,
        ),
      64 + padding,
    )
    const width = view.width + marginWidth
    const height = Math.max(view.height, notesHeight)
    const [x1, y1] = view.convertToPdfPoint(0, 0)
    const [x2, y2] = view.convertToPdfPoint(width, height)
    const box = [
      Math.min(x1, x2),
      Math.min(y1, y2),
      Math.abs(x2 - x1),
      Math.abs(y2 - y1),
    ] as const
    page.setMediaBox(...box)
    page.setCropBox(...box)
    page.setTrimBox(...box)
    // Draw in the upright viewport coordinate system even when the original
    // sheet has an intrinsic rotation, a cropped origin, or custom user units.
    const [rightX, rightY] = view.convertToPdfPoint(1, 0)
    const [upX, upY] = view.convertToPdfPoint(0, -1)
    const marksByNote = marginNotes.map(({ mark }) =>
      drawMark(page, view, mark.position, mark.number, bold),
    )
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(
        rightX - x1,
        rightY - y1,
        upX - x1,
        upY - y1,
        x1,
        y1,
      ),
    )
    if (height > view.height) {
      page.drawRectangle({
        x: 0,
        y: -height,
        width: view.width,
        height: height - view.height,
        color: white,
      })
    }
    page.drawRectangle({
      x: view.width,
      y: -height,
      width: marginWidth,
      height,
      color: rgb(0.98, 0.97, 0.95),
    })
    const left = view.width + padding
    page.drawText('Review notes', {
      font: bold,
      size: 19,
      x: left,
      y: -34,
      color: ink,
    })
    let y = -64
    for (const [index, { heading, paragraphs }] of marginNotes.entries()) {
      page.drawText(heading, { font: bold, size: 12, x: left, y, color: ink })
      const [targetX, targetY] = view.convertToPdfPoint(0, -y - 34)
      const link = document.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: marksByNote[index],
        Border: [0, 0, 0],
        Dest: [page.ref, PDFName.of('XYZ'), targetX, targetY, null],
      })
      page.node.addAnnot(document.context.register(link))
      y -= 19
      for (const { x, lines } of paragraphs) {
        for (const line of lines) {
          await drawNoteLine(page, line, left + x, y)
          y -= lineHeight
        }
        y -= 6
      }
      page.drawLine({
        start: { x: left, y: y + 2 },
        end: { x: width - padding, y: y + 2 },
        thickness: 0.7,
        color: rgb(0.87, 0.84, 0.8),
      })
      y -= 15
    }
    page.pushOperators(popGraphicsState())
  }
  return document.save()
}

function wrapLines(
  text: string,
  width: number,
  measure: (line: string) => number,
) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    .split('\n')
    .flatMap((paragraph) => {
      let line = ''
      const lines: string[] = []
      for (const word of paragraph.match(/\S+| +/g) ?? []) {
        if (measure(line + word) <= width) {
          line += word
          continue
        }
        if (line.trim()) lines.push(line.trimEnd())
        line = ''
        if (!word.trim()) continue
        for (const character of word) {
          if (line && measure(line + character) > width) {
            lines.push(line)
            line = ''
          }
          line += character
        }
      }
      return [...lines, line.trimEnd()]
    })
}

function drawMark(
  page: PDFPage,
  view: ReturnType<PDFPageProxy['getViewport']>,
  position: MarkPosition,
  number: number,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
) {
  const map = (x: number, y: number) => {
    const [pdfX, pdfY] = view.convertToPdfPoint(x, y)
    return { x: pdfX, y: pdfY }
  }
  const bounds = (left: PointPosition, right: PointPosition) => ({
    x: Math.min(left.x, right.x),
    y: Math.min(left.y, right.y),
    width: Math.abs(right.x - left.x),
    height: Math.abs(right.y - left.y),
  })
  const hex = markColour(position)
  const color = rgb(
    ...([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [
      number,
      number,
      number,
    ]),
  )
  const thickness = [1, 2, 4, 6].includes(position.strokeWidth ?? 0)
    ? position.strokeWidth!
    : 2
  const line = (start: PointPosition, end: PointPosition) =>
    page.drawLine({ start, end, color, thickness, lineCap: LineCapStyle.Round })
  const x = position.x * view.width
  const y = position.y * view.height
  const end = map(
    x + (position.w ?? 0) * view.width,
    y + (position.h ?? 0) * view.height,
  )
  const box = bounds(map(x, y), end)
  if (position.tool === 'pen' || position.tool === 'arrow') {
    const points =
      position.points?.map((point) =>
        map(point.x * view.width, point.y * view.height),
      ) ?? []
    for (let i = 1; i < points.length; i++) line(points[i - 1], points[i])
    if (position.tool === 'arrow' && points.length >= 2) {
      const tip = points.at(-1)!
      const start = points.at(-2)!
      const angle = Math.atan2(tip.y - start.y, tip.x - start.x)
      for (const offset of [-0.5, 0.5]) {
        line(tip, {
          x: tip.x - 10 * Math.cos(angle + offset),
          y: tip.y - 10 * Math.sin(angle + offset),
        })
      }
    }
  } else if (position.tool === 'ellipse') {
    page.drawEllipse({
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      xScale: box.width / 2,
      yScale: box.height / 2,
      borderColor: color,
      borderWidth: thickness,
    })
  } else if (position.tool === 'highlight') {
    page.drawRectangle({ ...box, color, opacity: 0.25 })
  } else if (position.w !== undefined && position.h !== undefined) {
    page.drawRectangle({ ...box, borderColor: color, borderWidth: thickness })
  }
  const label = String(number)
  const size = 10
  const labelWidth = font.widthOfTextAtSize(label, size)
  const radius = Math.max(10, labelWidth / 2 + 4)
  const margin = radius + 1
  const cx = Math.max(margin, Math.min(view.width - margin, x))
  const cy = Math.max(margin, Math.min(view.height - margin, y))
  const badge = bounds(
    map(cx - radius, cy - radius),
    map(cx + radius, cy + radius),
  )
  page.drawEllipse({
    ...map(cx, cy),
    xScale: badge.width / 2,
    yScale: badge.height / 2,
    color,
    borderColor: white,
    borderWidth: 1,
  })
  page.drawText(label, {
    ...map(cx - labelWidth / 2, cy + 3.5),
    font,
    size,
    color: white,
    rotate: degrees(view.rotation),
  })
  return [badge.x, badge.y, badge.x + badge.width, badge.y + badge.height]
}
