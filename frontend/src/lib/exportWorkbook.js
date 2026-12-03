export async function createWorkbook(rows, tables) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const slots = new Map(tables.timeslot.map((slot) => [slot.timeslot_id, slot]))
  const subjects = new Map(tables.subject.map((subject) => [subject.subject_id, subject]))
  const days = Object.entries({ Mon: 'จันทร์', Tue: 'อังคาร', Wed: 'พุธ', Thu: 'พฤหัสบดี', Fri: 'ศุกร์' })
  const periods = [...new Set(tables.timeslot.map((slot) => Number(slot.period)))].sort((a, b) => a - b)
  const timetableWidth = periods.length + 1
  const sheetNames = new Set()

  for (const group of tables.student_group) {
    const lessons = rows.filter((row) => row.group_id === group.group_id)
    if (!lessons.length) continue
    const base = group.group_id.replace(/[\\/*?:\[\]]/g, '_').replace(/^'+|'+$/g, '') || 'กลุ่ม'
    let name = base.slice(0, 31)
    for (let suffix = 2; sheetNames.has(name.toLowerCase()) || /^history$/i.test(name); suffix++) {
      const label = `-${suffix}`
      name = base.slice(0, 31 - label.length) + label
    }
    sheetNames.add(name.toLowerCase())
    const sheet = workbook.addWorksheet(name, {
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
    })
    for (let col = 1; col <= timetableWidth; col++) sheet.getColumn(col).width = col === 1 ? 18 : 16
    sheet.mergeCells(1, 1, 1, timetableWidth)
    sheet.getCell('A1').value = `ตารางเรียน ${group.group_id} · ${group.group_name}`
    sheet.getRow(1).height = 36
    const summary = sheet.addRow(['รหัสวิชา', 'ชื่อวิชา', '', '', 'ทฤษฎี', 'ปฏิบัติ', 'หน่วยกิต', 'จัดแล้ว (คาบ)'])
    const subjectCounts = new Map()
    const grid = new Map()
    for (const lesson of lessons) {
      subjectCounts.set(lesson.subject_id, (subjectCounts.get(lesson.subject_id) ?? 0) + 1)
      const slot = slots.get(lesson.timeslot_id)
      grid.set(`${slot.day}|${Number(slot.period)}`, lesson)
    }
    sheet.mergeCells(summary.number, 2, summary.number, 4)
    for (const [id, count] of [...subjectCounts].sort(([a], [b]) => a.localeCompare(b))) {
      const subject = subjects.get(id)
      const line = sheet.addRow([id, subject.subject_name, '', '', Number(subject.theory), Number(subject.practice), subject.credit, count])
      sheet.mergeCells(line.number, 2, line.number, 4)
      line.height = 30
    }
    sheet.addRow(['รวมคาบเรียน', '', '', '', '', '', '', lessons.length])
    sheet.addRow([])
    const gridHeader = sheet.addRow(['วัน / คาบ', ...periods.map((period) => `คาบ ${period}`)])
    for (const [day, title] of days) {
      const daySlots = new Map(tables.timeslot.filter((slot) => slot.day === day).map((slot) => [Number(slot.period), slot]))
      if (!daySlots.size) continue
      const times = sheet.addRow([title, ...periods.map((period) => {
        const slot = daySlots.get(period)
        return slot ? `${slot.start}–${slot.end}` : ''
      })])
      times.height = 20
      const line = sheet.addRow([''])
      line.height = 80
      for (let i = 0; i < periods.length; i++) {
        const period = periods[i]
        const lesson = grid.get(`${day}|${period}`)
        if (period === 5) { line.getCell(i + 2).value = 'พัก'; continue }
        if (!lesson) continue
        let end = i
        while (end + 1 < periods.length && periods[end + 1] === periods[end] + 1 && periods[end + 1] !== 5) {
          const next = grid.get(`${day}|${periods[end + 1]}`)
          if (next?.subject_id !== lesson.subject_id || next.teacher_id !== lesson.teacher_id || next.room_id !== lesson.room_id) break
          end++
        }
        if (end > i) sheet.mergeCells(line.number, i + 2, line.number, end + 2)
        line.getCell(i + 2).value = `${lesson.subject_id}\n${subjects.get(lesson.subject_id).subject_name}\n${lesson.teacher_id} [${lesson.room_id}]`
        i = end
      }
    }
    const width = Math.max(8, timetableWidth)
    sheet.pageSetup.printArea = `A1:${sheet.getRow(sheet.rowCount).getCell(width).address}`
    for (let index = 1; index <= sheet.rowCount; index++) {
      const line = sheet.getRow(index)
      const heading = [1, summary.number, gridHeader.number].includes(index)
      const columns = index >= gridHeader.number || index === 1 ? timetableWidth : 8
      for (let col = 1; col <= columns; col++) {
        const cell = line.getCell(col)
        cell.font = { name: 'Sarabun', size: index === 1 ? 16 : 11, bold: heading }
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
        if (heading) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } }
        if (index >= gridHeader.number || index === summary.number) {
          const edge = { style: 'thin', color: { argb: 'FF9CA3AF' } }
          cell.border = { top: edge, bottom: edge, left: edge, right: edge }
        }
      }
    }
  }
  return workbook
}

export async function downloadWorkbook(rows, tables) {
  const workbook = await createWorkbook(rows, tables)
  const buffer = await workbook.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'timetable.xlsx'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
