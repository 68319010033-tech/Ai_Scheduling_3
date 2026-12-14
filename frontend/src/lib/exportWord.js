// ส่งออกตารางเรียน Word (.docx) รูปแบบทางการ (ไม่มีโลโก้) แยกหน้าตามกลุ่มเรียน
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeightRule,
  Packer,
  PageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx'
import { buildFormalSheetData } from './formalSheet.js'
import { groupAdvisorInfo } from './timetableSections.js'

const PAGE_WIDTH = 15800
const THIN_BORDER = { style: BorderStyle.SINGLE, size: 4, color: '000000' }
const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
const GRID_BORDERS = {
  top: THIN_BORDER,
  bottom: THIN_BORDER,
  left: THIN_BORDER,
  right: THIN_BORDER,
  insideHorizontal: THIN_BORDER,
  insideVertical: THIN_BORDER,
}
const INVISIBLE_BORDERS = {
  top: NO_BORDER,
  bottom: NO_BORDER,
  left: NO_BORDER,
  right: NO_BORDER,
  insideHorizontal: NO_BORDER,
  insideVertical: NO_BORDER,
}

function textPara(text, { bold = false, size = 18, align = AlignmentType.CENTER, before = 0, after = 0 } = {}) {
  return new Paragraph({
    alignment: align,
    spacing: { before, after, line: 220 },
    children: [
      new TextRun({
        text: String(text ?? ''),
        bold,
        size,
        sizeComplexScript: size,
        font: 'Sarabun',
      }),
    ],
  })
}

function metaPara(label, value) {
  return new Paragraph({
    alignment: AlignmentType.LEFT,
    spacing: { before: 20, after: 20, line: 230 },
    children: [
      new TextRun({ text: `${label}  `, bold: true, size: 19, sizeComplexScript: 19, font: 'Sarabun' }),
      new TextRun({ text: String(value ?? ''), bold: false, size: 19, sizeComplexScript: 19, font: 'Sarabun' }),
    ],
  })
}

function summaryCell(text, width, { bold = false, align = AlignmentType.CENTER, span = 1 } = {}) {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    columnSpan: span,
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: 25, bottom: 25, left: 50, right: 50 },
    children: [textPara(text, { bold, size: 16, align })],
  })
}

function buildSummaryTable(data, totalWidth) {
  const half = Math.floor(totalWidth / 2)
  const codeW = 1120
  const numW = 380
  const nameW = half - codeW - numW * 4
  const colWidths = [codeW, nameW, numW, numW, numW, numW, codeW, nameW, numW, numW, numW, numW]

  const headerCells = () => [
    summaryCell('รหัสวิชา', codeW, { bold: true }),
    summaryCell('ชื่อวิชา', nameW, { bold: true }),
    summaryCell('ท', numW, { bold: true }),
    summaryCell('ป', numW, { bold: true }),
    summaryCell('น', numW, { bold: true }),
    summaryCell('ช', numW, { bold: true }),
  ]

  const subjectCells = (subj) => [
    summaryCell(subj ? subj.subject_id : '', codeW),
    summaryCell(subj ? subj.subject_name : '', nameW, { align: AlignmentType.LEFT }),
    summaryCell(subj ? subj.theory : '', numW),
    summaryCell(subj ? subj.practice : '', numW),
    summaryCell(subj ? subj.credit : '', numW),
    summaryCell(subj ? subj.hours : '', numW),
  ]

  const rows = [
    new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: [...headerCells(), ...headerCells()],
    }),
    ...data.summaryRows.map((sRow) => {
      const rightCells = sRow.isTotalRow
        ? [
            summaryCell('รวม', codeW + nameW, { bold: true, span: 2 }),
            summaryCell(data.totals.theory, numW, { bold: true }),
            summaryCell(data.totals.practice, numW, { bold: true }),
            summaryCell(data.totals.credit, numW, { bold: true }),
            summaryCell(data.totals.hours, numW, { bold: true }),
          ]
        : subjectCells(sRow.right)

      return new TableRow({
        cantSplit: true,
        children: [...subjectCells(sRow.left), ...rightCells],
      })
    }),
  ]

  return new Table({
    rows,
    layout: TableLayoutType.FIXED,
    columnWidths: colWidths,
    borders: GRID_BORDERS,
  })
}

function buildTopHeaderTable(data) {
  const leftW = 4300
  const rightW = PAGE_WIDTH - leftW
  const leftChildren = [
    textPara(data.title, { bold: true, size: 26, align: AlignmentType.CENTER, before: 40, after: 120 }),
    ...data.metaRows.map((m) => metaPara(m.label, m.value)),
  ]

  return new Table({
    layout: TableLayoutType.FIXED,
    columnWidths: [leftW, rightW],
    borders: INVISIBLE_BORDERS,
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: leftW, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 40, bottom: 40, left: 40, right: 120 },
            children: leftChildren,
          }),
          new TableCell({
            width: { size: rightW, type: WidthType.DXA },
            verticalAlign: VerticalAlign.TOP,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            children: [buildSummaryTable(data, rightW)],
          }),
        ],
      }),
    ],
  })
}

function buildTimetableGridTable(data) {
  const dayColW = 1380
  const pCount = Math.max(1, data.periods.length)
  const periodW = Math.floor((PAGE_WIDTH - dayColW) / pCount)
  const colWidths = [dayColW, ...Array(pCount).fill(periodW)]

  const headerRow = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: [
      new TableCell({
        width: { size: dayColW, type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 40, bottom: 40, left: 30, right: 30 },
        children: [textPara('วัน/คาบ/เวลา', { bold: true, size: 17 })],
      }),
      ...data.periods.map((p) => new TableCell({
        width: { size: periodW, type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 30, bottom: 30, left: 20, right: 20 },
        children: p.time
          ? [
              textPara(String(p.period), { bold: true, size: 18 }),
              textPara(p.time, { bold: true, size: 14 }),
            ]
          : [textPara(String(p.period), { bold: true, size: 18 })],
      })),
    ],
  })

  const dayRows = data.dayRows.map((dayRow) => new TableRow({
    cantSplit: true,
    height: { value: 980, rule: HeightRule.ATLEAST },
    children: [
      new TableCell({
        width: { size: dayColW, type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 40, bottom: 40, left: 30, right: 30 },
        children: [textPara(dayRow.label, { bold: true, size: 18 })],
      }),
      ...dayRow.blocks.map((block) => new TableCell({
        width: { size: periodW * block.span, type: WidthType.DXA },
        columnSpan: block.span,
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 40, bottom: 40, left: 30, right: 30 },
        children: block.isBreak
          ? [textPara('พัก', { bold: false, size: 18 })]
          : block.lines.length
            ? block.lines.map((line) => textPara(line, { size: 17 }))
            : [textPara('', { size: 16 })],
      })),
    ],
  }))

  return new Table({
    layout: TableLayoutType.FIXED,
    columnWidths: colWidths,
    borders: GRID_BORDERS,
    rows: [headerRow, ...dayRows],
  })
}

export async function createWord(rows, tables, options = {}) {
  const targets = Array.isArray(options.entries) && options.entries.length
    ? options.entries.map((entry) => ({
        mode: entry.mode || 'group',
        id: String(entry.id || entry.key?.split(':').slice(1).join(':') || '').trim(),
        rows: Array.isArray(entry.rows) ? entry.rows : rows,
      })).filter((entry) => entry.id)
    : (() => {
        const filterAdvisorId = String(options.advisorId ?? '').trim()
        const out = []
        for (const group of tables.student_group ?? []) {
          const lessons = rows.filter((row) => String(row.group_id) === String(group.group_id))
          if (!lessons.length) continue
          const advInfo = groupAdvisorInfo(tables, group.group_id, lessons)
          if (filterAdvisorId && advInfo?.advisorId !== filterAdvisorId) continue
          out.push({ mode: 'group', id: String(group.group_id), rows: lessons })
        }
        return out
      })()

  const sections = targets.map((target) => {
    const data = buildFormalSheetData({ rows: target.rows, tables, mode: target.mode, id: target.id })
    return {
      properties: {
        page: {
          size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE },
          margin: { top: 460, bottom: 460, left: 480, right: 480 },
        },
      },
      children: [
        buildTopHeaderTable(data),
        textPara('', { size: 10, before: 80, after: 80 }),
        buildTimetableGridTable(data),
      ],
    }
  })

  return Packer.toBlob(new Document({ sections }))
}
