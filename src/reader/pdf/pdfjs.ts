// Lazily configured PDF.js. The worker and all runtime assets (CMaps, standard
// fonts, WebAssembly image decoders) are bundled locally; nothing is fetched remotely.
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export { pdfjs }

const assets = (dir: string) => new URL(`${import.meta.env.BASE_URL}pdfjs/${dir}/`, location.href).href

export async function openPdf(src: { data?: ArrayBuffer; url?: string }) {
  const task = pdfjs.getDocument({
    ...(src.url ? { url: src.url, rangeChunkSize: 1 << 20, disableAutoFetch: true, disableStream: false } : { data: new Uint8Array(src.data!) }),
    enableXfa: false,
    useSystemFonts: true,
    cMapUrl: assets('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assets('standard_fonts'),
    wasmUrl: assets('wasm'),
    iccUrl: assets('iccs'),
    stopAtErrors: false,
  })
  return task.promise
}
