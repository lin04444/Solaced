// Copies PDF.js runtime assets (CMaps, standard fonts, WebAssembly decoders,
// ICC profiles) into public/pdfjs so PDFs render fully offline.
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'node_modules', 'pdfjs-dist')
const dest = join(root, 'public', 'pdfjs')
mkdirSync(dest, { recursive: true })
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  if (existsSync(join(src, d))) cpSync(join(src, d), join(dest, d), { recursive: true })
}
cpSync(join(src, 'LICENSE'), join(dest, 'LICENSE'))
console.log('PDF.js assets copied to public/pdfjs')
