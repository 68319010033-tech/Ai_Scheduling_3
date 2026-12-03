import Papa from 'papaparse'

export async function readCsvFile(file) {
  let text = await file.text()
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1) // ตัด BOM
  const res = Papa.parse(text, { header: true, skipEmptyLines: 'greedy' })
  const columns = (res.meta.fields ?? []).map((c) => c.trim())
  const rows = res.data.map((r) => {
    const o = {}
    ;(res.meta.fields ?? []).forEach((f, i) => { o[columns[i]] = String(r[f] ?? '').trim() })
    return o
  })
  return { columns, rows, sourceName: file.name, parseErrors: res.errors.map((e) => e.message) }
}

// ดาวน์โหลด CSV แบบ UTF-8 BOM ตามไฟล์ต้นทาง
export function encodeCsv(columns, rows) {
  const csv = Papa.unparse({ fields: columns, data: rows.map((r) => columns.map((c) => r[c] ?? '')) }, { newline: '\r\n' })
  return '\ufeff' + csv
}

export function downloadCsv(filename, columns, rows) {
  downloadBlob(filename, new Blob([encodeCsv(columns, rows)], { type: 'text/csv;charset=utf-8' }))
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
