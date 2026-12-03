// สร้างไฟล์ PDF ขนาด A4 (แนวนอน/แนวตั้ง) จากภาพหน้าตารางโดยตรง ไม่ต้องเปิดหน้าต่างพิมพ์

const encoder = new TextEncoder()

/**
 * สร้าง PDF 1.4 หลายหน้าจากรายการภาพ JPEG ({ bytes: Uint8Array, width: number, height: number })
 */
export function buildPdfBlob(pages, layout = 'landscape') {
  if (!Array.isArray(pages) || !pages.length) {
    throw new Error('ไม่มีหน้าตารางสำหรับสร้าง PDF')
  }

  const isPortrait = layout === 'portrait'
  const pageW = isPortrait ? 595.28 : 841.89
  const pageH = isPortrait ? 841.89 : 595.28
  const margin = 24
  const availW = pageW - margin * 2
  const availH = pageH - margin * 2

  const parts = []
  let byteOffset = 0
  const offsets = [0]

  const pushBytes = (arr) => {
    parts.push(arr)
    byteOffset += arr.length
  }
  const pushText = (str) => pushBytes(encoder.encode(str))

  // Header + binary comment
  pushText('%PDF-1.4\n%')
  pushBytes(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

  const pageObjIds = pages.map((_, i) => 3 + i * 3)
  const totalObjs = 2 + pages.length * 3

  // Obj 1: Catalog
  offsets[1] = byteOffset
  pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')

  // Obj 2: Pages tree
  offsets[2] = byteOffset
  pushText(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`)

  // Each page: Page obj, Content stream obj, Image XObject
  pages.forEach((img, index) => {
    const pageId = 3 + index * 3
    const contentId = 4 + index * 3
    const imgId = 5 + index * 3

    const scale = Math.min(availW / img.width, availH / img.height)
    const drawW = img.width * scale
    const drawH = img.height * scale
    const x = margin + (availW - drawW) / 2
    const y = pageH - margin - drawH

    const streamText = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm\n/Im0 Do\nQ\n`
    const streamBytes = encoder.encode(streamText)

    offsets[pageId] = byteOffset
    pushText(
      `${pageId} 0 obj\n` +
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
      `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\n` +
      `endobj\n`
    )

    offsets[contentId] = byteOffset
    pushText(`${contentId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`)
    pushBytes(streamBytes)
    pushText('endstream\nendobj\n')

    offsets[imgId] = byteOffset
    pushText(
      `${imgId} 0 obj\n` +
      `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\n` +
      `stream\n`
    )
    pushBytes(img.bytes)
    pushText('\nendstream\nendobj\n')
  })

  // Xref table (every entry strictly 20 bytes)
  const xrefOffset = byteOffset
  pushText(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`)
  for (let id = 1; id <= totalObjs; id++) {
    pushText(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  }

  pushText(
    `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`
  )

  return new Blob(parts, { type: 'application/pdf' })
}

/**
 * แปลง DOM element แต่ละหน้าเป็นภาพ JPEG 2x แล้วรวมเป็นไฟล์ PDF ขนาด A4
 */
export async function renderElementsToPdf(elements, { layout = 'landscape', onProgress } = {}) {
  if (!elements?.length) {
    throw new Error('ไม่มีหน้าตารางสำหรับสร้าง PDF')
  }
  const { toCanvas, getFontEmbedCSS } = await import('html-to-image')
  await document.fonts?.ready

  let fontEmbedCSS = ''
  try {
    fontEmbedCSS = await getFontEmbedCSS(elements[0])
  } catch {
    fontEmbedCSS = ''
  }

  const pages = []
  for (let i = 0; i < elements.length; i++) {
    onProgress?.(i + 1, elements.length)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const canvas = await toCanvas(elements[i], {
      backgroundColor: '#ffffff',
      pixelRatio: 2,
      cacheBust: false,
      fontEmbedCSS,
    })
    if (!canvas.width || !canvas.height) {
      throw new Error('ไม่สามารถจับภาพตารางสำหรับ PDF ได้')
    }
    const jpegBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('เข้ารหัสภาพหน้า PDF ไม่สำเร็จ'))),
        'image/jpeg',
        0.92
      )
    })
    const bytes = new Uint8Array(await jpegBlob.arrayBuffer())
    pages.push({ bytes, width: canvas.width, height: canvas.height })
  }

  return buildPdfBlob(pages, layout)
}
