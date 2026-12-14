// ส่งออกตารางเรียน Excel (.xlsx) รูปแบบทางการ (ไม่มีโลโก้) แยกชีตตามกลุ่มเรียน
// ใช้คอลัมน์จริงแบบกระชับ (เช่น 10 คาบ = 17 คอลัมน์ A–Q แทนที่จะแตกย่อยทุกคาบ) พร้อม 3 แถวย่อยต่อวันและปรับความสูงแถวอัตโนมัติ
import { buildFormalSheetData } from './formalSheet.js'
import { groupAdvisorInfo } from './timetableSections.js'

const THIN = { style: 'thin', color: { argb: 'FF000000' } }
const WHITE_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } }

/**
 * กำหนดเส้นขอบเฉพาะขอบนอกของช่วงเซลล์ (r1..r2, c1..c2) โดยแยก style object ของแต่ละเซลล์
 * เพื่อไม่ให้เกิดเส้นขอบซ้อนหรือแหว่งใน Excel / Google Sheets / WPS Office
 */
function setOuterBorder(sheet, r1, c1, r2, c2, { top = THIN, bottom = THIN, left = THIN, right = THIN } = {}) {
  for (let r = r1; r <= r2; r++) {
    const row = sheet.getRow(r)
    for (let c = c1; c <= c2; c++) {
      const cell = row.getCell(c)
      const next = { ...(cell.border ?? {}) }
      if (r === r1 && top) next.top = top
      if (r === r2 && bottom) next.bottom = bottom
      if (c === c1 && left) next.left = left
      if (c === c2 && right) next.right = right
      cell.border = next
    }
  }
}

function setBox(sheet, r1, c1, r2, c2, value, { font, alignment, border, fill } = {}) {
  if (r1 !== r2 || c1 !== c2) {
    sheet.mergeCellsWithoutStyle(r1, c1, r2, c2)
  }
  const master = sheet.getCell(r1, c1)
  master.value = value
  if (font) master.font = font
  if (alignment) master.alignment = alignment
  if (fill) {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        sheet.getCell(r, c).fill = fill
      }
    }
  }
  if (border) {
    setOuterBorder(sheet, r1, c1, r2, c2, border === true ? {} : border)
  }
}

function estimateLines(text, maxCharsPerLine) {
  const str = String(text ?? '').trim()
  if (!str) return 1
  const cap = Math.max(8, maxCharsPerLine)
  return str.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / cap)), 0)
}

/**
 * คำนวณแผนที่คอลัมน์ Excel ให้หัวตาราง (ซ้าย: ข้อมูลกลุ่ม, ขวา: สรุปรายวิชา 2 ฝั่ง)
 * ตรงแนวพอดีกับคอลัมน์คาบเรียนด้านล่าง โดยแยกเป็น 4 คอลัมน์ย่อยเฉพาะ 2 คาบที่วาง ท/ป/น/ช เท่านั้น
 */
function buildColumnPlan(periodCount) {
  const P = Math.max(1, periodCount)
  const PERIOD_W = 15
  const SUB_W = PERIOD_W / 4 // 3.75 × 4 = 15 (เท่าความกว้าง 1 คาบพอดี)
  const DAY_W = 13

  // กรณีมาตรฐาน (ตั้งแต่ 8 คาบขึ้นไป เช่น 10 หรือ 12 คาบ)
  if (P >= 8) {
    const infoPeriods = P >= 10 ? 2 : 1
    const remP = P - infoPeriods
    const leftHalfP = Math.ceil(remP / 2)
    const rightHalfP = remP - leftHalfP
    const leftNumPeriodIdx = infoPeriods + leftHalfP - 1
    const rightNumPeriodIdx = P - 1

    const colWidths = [DAY_W]
    const dayRange = { start: 1, end: 1 }
    const periodRanges = []
    let cur = 2

    for (let i = 0; i < P; i++) {
      if (i === leftNumPeriodIdx || i === rightNumPeriodIdx) {
        periodRanges.push({ start: cur, end: cur + 3 })
        colWidths.push(SUB_W, SUB_W, SUB_W, SUB_W)
        cur += 4
      } else {
        periodRanges.push({ start: cur, end: cur })
        colWidths.push(PERIOD_W)
        cur += 1
      }
    }

    const totalCols = cur - 1
    const infoEndCol = periodRanges[infoPeriods - 1].end
    const makeHalf = (startPIdx, endPIdx) => {
      const codeP = periodRanges[startPIdx]
      const nameStartCol = periodRanges[startPIdx + 1].start
      const nameEndCol = periodRanges[endPIdx - 1].end
      const numP = periodRanges[endPIdx]
      const nameWidth = (endPIdx - startPIdx - 1) * PERIOD_W
      return {
        codeStart: codeP.start,
        codeEnd: codeP.end,
        nameStart: nameStartCol,
        nameEnd: nameEndCol,
        nameWidth,
        thCol: numP.start,
        prCol: numP.start + 1,
        crCol: numP.start + 2,
        hrCol: numP.start + 3,
      }
    }

    return {
      totalCols,
      colWidths,
      dayRange,
      periodRanges,
      infoLabelRange: { start: 1, end: 1 },
      infoValueRange: { start: 2, end: infoEndCol },
      infoEndCol,
      infoValueWidth: infoPeriods * PERIOD_W,
      leftHalf: makeHalf(infoPeriods, leftNumPeriodIdx),
      rightHalf: makeHalf(leftNumPeriodIdx + 1, rightNumPeriodIdx),
    }
  }

  // Fallback สำหรับชุดทดสอบที่มีคาบน้อยกว่า 8 คาบ (วาง 14 คอลัมน์คงที่ด้านบนและกระจายด้านล่าง)
  const colWidths = [DAY_W, 14, 14, 12, 22, 3.8, 3.8, 3.8, 3.8, 12, 22, 3.8, 3.8, 3.8, 3.8]
  const totalCols = colWidths.length
  const periodRanges = []
  const usable = totalCols - 1
  for (let i = 0; i < P; i++) {
    const start = 2 + Math.floor((i * usable) / P)
    const end = 2 + Math.floor(((i + 1) * usable) / P) - 1
    periodRanges.push({ start, end: Math.max(start, end) })
  }
  return {
    totalCols,
    colWidths,
    dayRange: { start: 1, end: 1 },
    periodRanges,
    infoLabelRange: { start: 1, end: 1 },
    infoValueRange: { start: 2, end: 3 },
    infoEndCol: 3,
    infoValueWidth: 28,
    leftHalf: { codeStart: 4, codeEnd: 4, nameStart: 5, nameEnd: 5, nameWidth: 22, thCol: 6, prCol: 7, crCol: 8, hrCol: 9 },
    rightHalf: { codeStart: 10, codeEnd: 10, nameStart: 11, nameEnd: 11, nameWidth: 22, thCol: 12, prCol: 13, crCol: 14, hrCol: 15 },
  }
}

function resolveTargetEntries(rows, tables, options = {}) {
  if (Array.isArray(options.entries) && options.entries.length) {
    return options.entries.map((entry) => ({
      mode: entry.mode || 'group',
      id: String(entry.id || entry.key?.split(':').slice(1).join(':') || '').trim(),
      rows: Array.isArray(entry.rows) ? entry.rows : rows,
    })).filter((entry) => entry.id)
  }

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
}

export async function createWorkbook(rows, tables, options = {}) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const sheetNames = new Set()
  const targets = resolveTargetEntries(rows, tables, options)

  for (const target of targets) {
    const data = buildFormalSheetData({ rows: target.rows, tables, mode: target.mode, id: target.id })
    const plan = buildColumnPlan(data.periods.length)

    const base = String(target.id).replace(/[\\/*?:\[\]]/g, '_').replace(/^'+|'+$/g, '') || 'ตาราง'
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
        margins: { left: 0.28, right: 0.28, top: 0.3, bottom: 0.3, header: 0.12, footer: 0.12 },
      },
      views: [{ showGridLines: true }],
    })

    plan.colWidths.forEach((w, idx) => {
      sheet.getColumn(idx + 1).width = w
    })

    const topRows = Math.max(data.summaryRowCount + 1, 2 + data.metaRows.length)

    // พื้นสีขาวสะอาดในโซนหัวเรื่องด้านซ้าย (ไม่มีเส้นกริดย่อยกวนสายตาและไม่มีโลโก้)
    for (let r = 1; r <= topRows; r++) {
      for (let c = 1; c <= plan.infoEndCol; c++) {
        sheet.getCell(r, c).fill = WHITE_FILL
      }
    }

    // ส่วนหัวซ้าย: ชื่อตาราง + ข้อมูลกลุ่มเรียน
    setBox(sheet, 1, 1, 2, plan.infoEndCol, data.title, {
      font: { name: 'Sarabun', size: 15, bold: true },
      alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
      fill: WHITE_FILL,
    })

    data.metaRows.forEach((meta, idx) => {
      const r = 3 + idx
      setBox(sheet, r, plan.infoLabelRange.start, r, plan.infoLabelRange.end, meta.label, {
        font: { name: 'Sarabun', size: 11, bold: true },
        alignment: { vertical: 'middle', horizontal: 'left' },
        fill: WHITE_FILL,
      })
      setBox(sheet, r, plan.infoValueRange.start, r, plan.infoValueRange.end, meta.value, {
        font: { name: 'Sarabun', size: 11 },
        alignment: { vertical: 'middle', horizontal: 'left', wrapText: true },
        fill: WHITE_FILL,
      })
    })

    // ส่วนหัวขวา: ตารางสรุปรายวิชา 2 ฝั่ง
    const drawHalfHeader = (hl) => {
      const style = {
        font: { name: 'Sarabun', size: 11, bold: true },
        alignment: { vertical: 'middle', horizontal: 'center' },
        border: true,
        fill: WHITE_FILL,
      }
      setBox(sheet, 1, hl.codeStart, 1, hl.codeEnd, 'รหัสวิชา', style)
      setBox(sheet, 1, hl.nameStart, 1, hl.nameEnd, 'ชื่อวิชา', style)
      setBox(sheet, 1, hl.thCol, 1, hl.thCol, 'ท', style)
      setBox(sheet, 1, hl.prCol, 1, hl.prCol, 'ป', style)
      setBox(sheet, 1, hl.crCol, 1, hl.crCol, 'น', style)
      setBox(sheet, 1, hl.hrCol, 1, hl.hrCol, 'ช', style)
    }
    drawHalfHeader(plan.leftHalf)
    drawHalfHeader(plan.rightHalf)
    sheet.getRow(1).height = 24

    const drawSubjectCells = (rowNum, hl, subj) => {
      const center = {
        font: { name: 'Sarabun', size: 10.5 },
        alignment: { vertical: 'middle', horizontal: 'center' },
        border: true,
        fill: WHITE_FILL,
      }
      const left = {
        font: { name: 'Sarabun', size: 10.5 },
        alignment: { vertical: 'middle', horizontal: 'left', wrapText: true },
        border: true,
        fill: WHITE_FILL,
      }
      setBox(sheet, rowNum, hl.codeStart, rowNum, hl.codeEnd, subj ? subj.subject_id : '', center)
      setBox(sheet, rowNum, hl.nameStart, rowNum, hl.nameEnd, subj ? subj.subject_name : '', left)
      setBox(sheet, rowNum, hl.thCol, rowNum, hl.thCol, subj ? subj.theory : '', center)
      setBox(sheet, rowNum, hl.prCol, rowNum, hl.prCol, subj ? subj.practice : '', center)
      setBox(sheet, rowNum, hl.crCol, rowNum, hl.crCol, subj ? subj.credit : '', center)
      setBox(sheet, rowNum, hl.hrCol, rowNum, hl.hrCol, subj ? subj.hours : '', center)
    }

    for (let idx = 0; idx < topRows - 1; idx++) {
      const rowNum = 2 + idx
      const sRow = data.summaryRows[idx] ?? { left: null, right: null, isTotalRow: false }
      drawSubjectCells(rowNum, plan.leftHalf, sRow.left)

      if (sRow.isTotalRow) {
        const totalStyle = {
          font: { name: 'Sarabun', size: 11, bold: true },
          alignment: { vertical: 'middle', horizontal: 'center' },
          border: true,
          fill: WHITE_FILL,
        }
        setBox(sheet, rowNum, plan.rightHalf.codeStart, rowNum, plan.rightHalf.nameEnd, 'รวม', totalStyle)
        setBox(sheet, rowNum, plan.rightHalf.thCol, rowNum, plan.rightHalf.thCol, data.totals.theory, totalStyle)
        setBox(sheet, rowNum, plan.rightHalf.prCol, rowNum, plan.rightHalf.prCol, data.totals.practice, totalStyle)
        setBox(sheet, rowNum, plan.rightHalf.crCol, rowNum, plan.rightHalf.crCol, data.totals.credit, totalStyle)
        setBox(sheet, rowNum, plan.rightHalf.hrCol, rowNum, plan.rightHalf.hrCol, data.totals.hours, totalStyle)
      } else {
        drawSubjectCells(rowNum, plan.rightHalf, sRow.right)
      }

      // ปรับความสูงแถวอัตโนมัติตามจำนวนบรรทัดของชื่อกลุ่มเรียนและชื่อวิชา (กันข้อความโดนตัด)
      const metaForRow = rowNum >= 3 ? data.metaRows[rowNum - 3] : null
      const metaLines = metaForRow ? estimateLines(metaForRow.value, plan.infoValueWidth - 2) : 1
      const leftSubjLines = sRow.left ? estimateLines(sRow.left.subject_name, plan.leftHalf.nameWidth - 2) : 1
      const rightSubjLines = sRow.right ? estimateLines(sRow.right.subject_name, plan.rightHalf.nameWidth - 2) : 1
      const maxLines = Math.max(metaLines, leftSubjLines, rightSubjLines)
      sheet.getRow(rowNum).height = Math.max(22, maxLines * 18 + 6)
    }

    // เว้น 1 แถวว่างระหว่างตารางสรุปรายวิชาด้านบน กับตารางเรียนรายสัปดาห์ด้านล่าง
    const spacerRow = topRows + 1
    sheet.getRow(spacerRow).height = 14
    for (let c = 1; c <= plan.totalCols; c++) {
      sheet.getCell(spacerRow, c).fill = WHITE_FILL
    }

    // แถวหัวตารางเรียน: วัน/คาบ/เวลา + หมายเลขคาบและช่วงเวลา
    const gridHeaderRow = spacerRow + 1
    sheet.getRow(gridHeaderRow).height = 36
    setBox(sheet, gridHeaderRow, plan.dayRange.start, gridHeaderRow, plan.dayRange.end, 'วัน/คาบ/เวลา', {
      font: { name: 'Sarabun', size: 11, bold: true },
      alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
      border: true,
      fill: WHITE_FILL,
    })

    data.periods.forEach((p, idx) => {
      const pr = plan.periodRanges[idx]
      const label = p.time
        ? {
            richText: [
              { text: `${p.period}\n`, font: { name: 'Sarabun', size: 11.5, bold: true } },
              { text: p.time, font: { name: 'Sarabun', size: 9.5, bold: true } },
            ],
          }
        : `${p.period}`
      setBox(sheet, gridHeaderRow, pr.start, gridHeaderRow, pr.end, label, {
        font: { name: 'Sarabun', size: 11, bold: true },
        alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
        border: true,
        fill: WHITE_FILL,
      })
    })

    // แถวตารางแต่ละวัน: ใช้ 3 แถวย่อยต่อวันเหมือนแบบทางการ (แถว 1 = รหัสวิชา, แถว 2 = ครูผู้สอน, แถว 3 = [ห้อง])
    data.dayRows.forEach((dayRow, dIdx) => {
      const r1 = gridHeaderRow + 1 + dIdx * 3
      const r2 = r1 + 1
      const r3 = r1 + 2
      sheet.getRow(r1).height = 20
      sheet.getRow(r2).height = 24
      sheet.getRow(r3).height = 20

      setBox(sheet, r1, plan.dayRange.start, r3, plan.dayRange.end, dayRow.label, {
        font: { name: 'Sarabun', size: 11.5, bold: true },
        alignment: { vertical: 'middle', horizontal: 'center' },
        border: true,
        fill: WHITE_FILL,
      })

      let cursor = 0
      for (const block of dayRow.blocks) {
        const c1 = plan.periodRanges[cursor].start
        const c2 = plan.periodRanges[cursor + block.span - 1].end

        if (block.isBreak) {
          setBox(sheet, r1, c1, r3, c2, 'พัก', {
            font: { name: 'Sarabun', size: 11.5 },
            alignment: { vertical: 'middle', horizontal: 'center' },
            border: true,
            fill: WHITE_FILL,
          })
        } else if (!block.lines.length) {
          setBox(sheet, r1, c1, r3, c2, '', {
            font: { name: 'Sarabun', size: 10.5 },
            alignment: { vertical: 'middle', horizontal: 'center' },
            border: true,
            fill: WHITE_FILL,
          })
        } else {
          // วาง 3 แถวย่อยแยกกัน (บน = รหัสวิชา, กลาง = ครูผู้สอน, ล่าง = [รหัสห้อง]) พร้อมกรอบนอกกรอบเดียวสะอาดตา
          const line1 = block.lines[0] ?? ''
          const line2 = block.lines[1] ?? ''
          const line3 = block.lines.slice(2).join(' ')
          const cellFont = { name: 'Sarabun', size: 10.5 }
          const cellAlign = { vertical: 'middle', horizontal: 'center', wrapText: true }

          setBox(sheet, r1, c1, r1, c2, line1, {
            font: cellFont,
            alignment: cellAlign,
            fill: WHITE_FILL,
            border: { top: THIN, bottom: null, left: THIN, right: THIN },
          })
          setBox(sheet, r2, c1, r2, c2, line2, {
            font: cellFont,
            alignment: cellAlign,
            fill: WHITE_FILL,
            border: { top: null, bottom: null, left: THIN, right: THIN },
          })
          setBox(sheet, r3, c1, r3, c2, line3, {
            font: cellFont,
            alignment: cellAlign,
            fill: WHITE_FILL,
            border: { top: null, bottom: THIN, left: THIN, right: THIN },
          })
        }
        cursor += block.span
      }
    })

    sheet.pageSetup.printArea = `A1:${sheet.getRow(sheet.rowCount).getCell(plan.totalCols).address}`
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
