import { encodeCsv } from './csv.js'
import { TYPES, TYPE_KEYS } from './schema.js'

export async function createCleanedZip(tables) {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  for (const key of TYPE_KEYS) {
    const { file, columns } = TYPES[key]
    zip.file(file, encodeCsv(columns, tables[key].rows))
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
}
