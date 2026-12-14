// ส่งออกตารางเรียน Excel (.xlsx) รูปแบบทางการ (ไม่มีโลโก้) แยกชีตตามกลุ่มเรียน
import { buildFormalSheetData } from './formalSheet.js'
import { groupAdvisorInfo } from './timetableSections.js'

const THIN = { style: 'thin', color: { argb: 'FF000000' } }
const DOUBLE = { style: 'double', color: { argb: 'FF000000' } }
const ALL_THIN = { top: THIN, bottom: THIN, left: THIN, right: THIN }

function applyRangeBorder(sheet, rowNum, c1, c2, border = ALL_THIN) {
  const row = sheet.getRow(rowNum)
  for (let c = c1; c <= c2; c++) {
    row.getCell(c).border = { ...(row.getCell(c).border ?? {}), ...border }
  }
}

function setMergedCell(sheet, r1, c1, r2, c2, value, { font, alignment, border } = {}) {
  if (r1 !== r2 || c1 !== c2) {
    sheet.mergeCells(r1, c1, r2, c2)
  }
  const cell = sheet.getCell(r1, c1)
  cell.value = value
  if (font) cell.font = font
  if (alignment) cell.alignment = alignment
  if (border) {
    for (let r = r1; r <= r2; r++) {
      applyRangeBorder(sheet, r, c1, c2, border)
    }
  }
}

export async function createWorkbook(rows, tables, options = {}) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const sheetNames = new Set()
  const filterAdvisorId = String(options.advisorId ?? '').trim()

  for (const group of tables.student_group ?? []) {
    const lessons = rows.filter((row) => String(row.group_id) === String(group.group_id))
    if (!lessons.length) continue
    const advInfo = groupAdvisorInfo(tables, group.group_id, lessons)
    if (filterAdvisorId && advInfo?.advisorId !== filterAdvisorId) continue

    const data = buildFormalSheetData({ rows, tables, mode: 'group', id: group.group_id })
    const P = data.periods.length
    const MICRO = 4
    const totalCols = (P + 1) * MICRO

    const base = String(group.group_id).replace(/[\\/*?:\[\]]/g, '_').replace(/^'+|'+$/g, '') || 'กลุ่ม'
    let name = base.slice(0, 31)
    for (let suffix = 2; sheetNames.has(name.toLowerCase()) || /^history$/i.test(name); suffix++) {
      const label = `-${suffix}`
      name = base.slice(0, 31 - label.length) + label
    }
    sheetNames.add(name.toLowerCase())

    const sheet = workbook.addWorksheet(name, {
      pageSetup: {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
        horizontalCentered: true,
        margins: { left: 0.3, right: 0.3, top: 0.35, bottom: 0.35, header: 0.15, footer: 0.15 },
      },
      views: [{ showGridLines: true }],
    })

    for (let c = 1; c <= totalCols; c++) {
      sheet.getColumn(c).width = 3.5
    }

    // โครงสร้างคอลัมน์ส่วนหัว (ซ้าย = ข้อมูลกลุ่มเรียน ไม่มีโลโก้, ขวา = สรุปรายวิชา 2 ฝั่ง)
    const leftCols = P >= 8 ? 12 : 8
    const remCols = totalCols - leftCols
    const halfCols = Math.floor(remCols / 2)
    const codeSpan = Math.min(4, Math.max(2, Math.floor(halfCols * 0.2)))
    const nameSpan = halfCols - codeSpan - 4

    const halfLayout = (startCol) => {
      const codeEnd = startCol + codeSpan - 1
      const nameStart = codeEnd + 1
      const nameEnd = nameStart + nameSpan - 1
      const thCol = nameEnd + 1
      const prCol = thCol + 1
      const crCol = prCol + 1
      const hrCol = crCol + 1
      return { codeStart: startCol, codeEnd, nameStart, nameEnd, thCol, prCol, crCol, hrCol }
    }

    const leftHalf = halfLayout(leftCols + 1)
    const rightHalf = halfLayout(leftCols + 1 + halfCols)
    const topRows = data.summaryRowCount + 1

    // ส่วนหัวซ้าย: ชื่อตาราง + รายละเอียดกลุ่มเรียน (ไม่มีโลโก้)
    setMergedCell(sheet, 1, 1, 2, leftCols, data.title, {
      font: { name: 'Sarabun', size: 15, bold: true },
      alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
    })

    data.metaRows.forEach((meta, idx) => {
      const r = 3 + idx
      if (r > topRows) return
      setMergedCell(sheet, r, 1, r, 4, meta.label, {
        font: { name: 'Sarabun', size: 11, bold: true },
        alignment: { vertical: 'middle', horizontal: 'left' },
      })
      setMergedCell(sheet, r, 5, r, leftCols, meta.value, {
        font: { name: 'Sarabun', size: 11 },
        alignment: { vertical: 'middle', horizontal: 'left', wrapText: true },
      })
    })

    // ส่วนหัวขวา: ตารางสรุปรายวิชา 2 ฝั่ง (รหัสวิชา | ชื่อวิชา | ท | ป | น | ช)
    const drawHalfHeader = (hl) => {
      const headerStyle = {
        font: { name: 'Sarabun', size: 11, bold: true },
        alignment: { vertical: 'middle', horizontal: 'center' },
        border: ALL_THIN,
      }
      setMergedCell(sheet, 1, hl.codeStart, 1, hl.codeEnd, 'รหัสวิชา', headerStyle)
      setMergedCell(sheet, 1, hl.nameStart, 1, hl.nameEnd, 'ชื่อวิชา', headerStyle)
      setMergedCell(sheet, 1, hl.thCol, 1, hl.thCol, 'ท', headerStyle)
      setMergedCell(sheet, 1, hl.prCol, 1, hl.prCol, 'ป', headerStyle)
      setMergedCell(sheet, 1, hl.crCol, 1, hl.crCol, 'น', headerStyle)
      setMergedCell(sheet, 1, hl.hrCol, 1, hl.hrCol, 'ช', headerStyle)
    }
    drawHalfHeader(leftHalf)
    drawHalfHeader(rightHalf)
    sheet.getRow(1).height = 22

    const drawSubjectCells = (rowNum, hl, subj) => {
      const centerStyle = {
        font: { name: 'Sarabun', size: 10.5 },
        alignment: { vertical: 'middle', horizontal: 'center' },
        border: ALL_THIN,
      }
      const nameStyle = {
        font: { name: 'Sarabun', size: 10.5 },
        alignment: { vertical: 'middle', horizontal: 'left', wrapText: true },
        border: ALL_THIN,
      }
      setMergedCell(sheet, rowNum, hl.codeStart, rowNum, hl.codeEnd, subj ? subj.subject_id : '', centerStyle)
      setMergedCell(sheet, rowNum, hl.nameStart, rowNum, hl.nameEnd, subj ? subj.subject_name : '', nameStyle)
      setMergedCell(sheet, rowNum, hl.thCol, rowNum, hl.thCol, subj ? subj.theory : '', centerStyle)
      setMergedCell(sheet, rowNum, hl.prCol, rowNum, hl.prCol, subj ? subj.practice : '', centerStyle)
      setMergedCell(sheet, rowNum, hl.crCol, rowNum, hl.crCol, subj ? subj.credit : '', centerStyle)
      setMergedCell(sheet, rowNum, hl.hrCol, rowNum, hl.hrCol, subj ? subj.hours : '', centerStyle)
    }

    data.summaryRows.forEach((sRow, idx) => {
      const rowNum = 2 + idx
      sheet.getRow(rowNum).height = 20
      drawSubjectCells(rowNum, leftHalf, sRow.left)
      if (sRow.isTotalRow) {
        const totalStyle = {
          font: { name: 'Sarabun', size: 11, bold: true },
          alignment: { vertical: 'middle', horizontal: 'center' },
          border: ALL_THIN,
        }
        setMergedCell(sheet, rowNum, rightHalf.codeStart, rowNum, rightHalf.nameEnd, 'รวม', totalStyle)
        setMergedCell(sheet, rowNum, rightHalf.thCol, rowNum, rightHalf.thCol, data.totals.theory, totalStyle)
        setMergedCell(sheet, rowNum, rightHalf.prCol, rowNum, rightHalf.prCol, data.totals.practice, totalStyle)
        setMergedCell(sheet, rowNum, rightHalf.crCol, rowNum, rightHalf.crCol, data.totals.credit, totalStyle)
        setMergedCell(sheet, rowNum, rightHalf.hrCol, rowNum, rightHalf.hrCol, data.totals.hours, totalStyle)
      } else {
        drawSubjectCells(rowNum, rightHalf, sRow.right)
      }
    })

    // เส้นคั่นคู่ระหว่างส่วนหัวกับตารางเรียนรายสัปดาห์
    for (let c = 1; c <= totalCols; c++) {
      const cell = sheet.getRow(topRows).getCell(c)
      cell.border = { ...(cell.border ?? {}), bottom: DOUBLE }
    }

    // แถวหัวตารางเรียน: วัน/คาบ/เวลา + หมายเลขคาบและช่วงเวลา
    const gridHeaderRow = topRows + 1
    sheet.getRow(gridHeaderRow).height = 34
    setMergedCell(sheet, gridHeaderRow, 1, gridHeaderRow, MICRO, 'วัน/คาบ/เวลา', {
      font: { name: 'Sarabun', size: 11, bold: true },
      alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
      border: ALL_THIN,
    })

    data.periods.forEach((p, idx) => {
      const c1 = (idx + 1) * MICRO + 1
      const c2 = c1 + MICRO - 1
      const label = p.time
        ? {
            richText: [
              { text: `${p.period}\n`, font: { name: 'Sarabun', size: 11, bold: true } },
              { text: p.time, font: { name: 'Sarabun', size: 9.5, bold: true } },
            ],
          }
        : `${p.period}`
      setMergedCell(sheet, gridHeaderRow, c1, gridHeaderRow, c2, label, {
        font: { name: 'Sarabun', size: 11, bold: true },
        alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
        border: ALL_THIN,
      })
    })

    // แถวตารางแต่ละวัน (วันจันทร์ – วันศุกร์)
    data.dayRows.forEach((dayRow, dIdx) => {
      const rowNum = gridHeaderRow + 1 + dIdx
      sheet.getRow(rowNum).height = 68
      setMergedCell(sheet, rowNum, 1, rowNum, MICRO, dayRow.label, {
        font: { name: 'Sarabun', size: 11.5, bold: true },
        alignment: { vertical: 'middle', horizontal: 'center' },
        border: ALL_THIN,
      })

      let periodCursor = 0
      for (const block of dayRow.blocks) {
        const c1 = (periodCursor + 1) * MICRO + 1
        const c2 = (periodCursor + block.span) * MICRO + MICRO
        const text = block.isBreak ? 'พัก' : block.lines.join('\n')
        setMergedCell(sheet, rowNum, c1, rowNum, c2, text, {
          font: { name: 'Sarabun', size: block.isBreak ? 11.5 : 10.5 },
          alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
          border: ALL_THIN,
        })
        periodCursor += block.span
      }
    })

    sheet.pageSetup.printArea = `A1:${sheet.getRow(sheet.rowCount).getCell(totalCols).address}`
  }

  return workbook
}

export async function downloadWorkbook(rows, tables, options = {}) {
  const workbook = await createWorkbook(rows, tables, options)
  const buffer = await workbook.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const link = document.createElement('a')
  link.href = url
  link.download = options.filename || 'timetable.xlsx'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
