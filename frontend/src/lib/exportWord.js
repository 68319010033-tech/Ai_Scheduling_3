import { AlignmentType, BorderStyle, Document, Packer, PageOrientation, Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType } from 'docx'
import { createWorkbook } from './exportWorkbook.js'

const pageWidth = 15600
const border = { style: BorderStyle.SINGLE, size: 4, color: '000000' }

function paragraph(text, bold = false, size = 18) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 0, after: 0 },
    children: [new TextRun({ text, bold, size, sizeComplexScript: size, font: 'Sarabun' })],
  })
}

function wordTable(sheet, start, end, columns) {
  const width = Math.floor(pageWidth / columns)
  const rows = []
  for (let index = start; index <= end; index++) {
    const row = sheet.getRow(index)
    const cells = []
    for (let col = 1; col <= columns;) {
      const cell = row.getCell(col)
      let span = 1
      while (col + span <= columns && row.getCell(col + span).master.address === cell.address) span++
      cells.push(new TableCell({
        width: { size: width * span, type: WidthType.DXA },
        columnSpan: span,
        verticalAlign: VerticalAlign.CENTER,
        children: cell.text.split('\n').map((line) => paragraph(line, index === start)),
      }))
      col += span
    }
    rows.push(new TableRow({ children: cells, tableHeader: index === start, cantSplit: true }))
  }
  return new Table({
    rows, layout: TableLayoutType.FIXED,
    columnWidths: Array(columns).fill(width),
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
  })
}

export async function createWord(rows, tables, options = {}) {
  const workbook = await createWorkbook(rows, tables, options)
  const sections = workbook.worksheets.map((sheet) => {
    const values = sheet.getSheetValues()
    const summaryStart = values.findIndex((row) => row?.[1] === 'รหัสวิชา')
    const grid = values.findIndex((row) => row?.[1] === 'วัน / คาบ')
    const children = [paragraph(sheet.getCell('A1').text, true, 26)]
    if (summaryStart > 2 && sheet.getCell('A2').text) {
      children.push(paragraph(sheet.getCell('A2').text, false, 20))
    }
    children.push(
      wordTable(sheet, summaryStart > 0 ? summaryStart : 2, grid - 2, 8),
      paragraph('', false, 8),
      wordTable(sheet, grid, sheet.rowCount, sheet.getRow(grid).actualCellCount),
    )
    return {
      properties: { page: {
        size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE },
        margin: { top: 560, bottom: 560, left: 560, right: 560 },
      } },
      children,
    }
  })
  return Packer.toBlob(new Document({ sections }))
}
