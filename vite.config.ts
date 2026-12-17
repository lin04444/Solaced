import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

// Two builds from one code base:
//   vite build             → dist/      the interface of the Windows desktop app (Tauri)
//   vite build --mode web  → dist-web/  the installable offline web app for phones
// https://v2.tauri.app/start/frontend/vite/
export default defineConfig(({ mode, command }) => {
  const web = mode === 'web'
  return {
    base: web ? './' : '/',
    plugins: [react(), web && webApp(), command === 'build' && withoutSandbox()],
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
    clearScreen: false,
    server: { port: 1420, strictPort: true, host: '127.0.0.1' },
    envPrefix: ['VITE_', 'TAURI_ENV_'],
    build: {
      outDir: web ? 'dist-web' : 'dist',
      target: web ? ['es2022', 'safari16'] : 'chrome110',
      minify: 'esbuild',
      sourcemap: false,
      chunkSizeWarningLimit: 2000,
    },
    worker: { format: 'es' },
    test: { environment: 'jsdom', include: ['tests/unit/**/*.test.ts'] },
  } as never
})

/** Release builds get the empty sandbox module: the purchase sandbox is development-only. */
function withoutSandbox(): Plugin {
  const real = path.resolve('src/shop/commerce/sandbox.ts')
  const stub = path.resolve('src/shop/commerce/sandbox.release.ts')
  return {
    name: 'solaced-without-sandbox',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !/(^|\/)sandbox$/.test(source)) return null
      const r = await this.resolve(source, importer, { ...options, skipSelf: true })
      return r && path.resolve(r.id) === real ? stub : null
    },
  }
}

/** Manifest, home-screen metadata and an offline service worker for the web app. */
function webApp(): Plugin {
  let outDir = ''
  return {
    name: 'solaced-web-app',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir) },
    transformIndexHtml(html) {
      return html
        .replace('content="width=device-width, initial-scale=1.0"', 'content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover"')
        .replace('</head>', [
          '<link rel="manifest" href="./manifest.webmanifest" />',
          '<link rel="apple-touch-icon" href="./web/icon-180.png" />',
          '<meta name="apple-mobile-web-app-capable" content="yes" />',
          '<meta name="mobile-web-app-capable" content="yes" />',
          '<meta name="apple-mobile-web-app-title" content="Solaced" />',
          '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
          '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />',
          '<meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)" />',
          '<meta name="description" content="A quiet place for reading." />',
        ].join('\n    ') + '\n  </head>')
        .replace('href="/fonts/fonts.css"', 'href="./fonts/fonts.css"')
    },
    closeBundle() {
      const manifest = {
        name: 'Solaced',
        short_name: 'Solaced',
        description: 'A quiet place for reading.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: '#ffffff',
        theme_color: '#ffffff',
        icons: [
          { src: 'web/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: 'web/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      }
      fs.writeFileSync(path.join(outDir, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2))

      // Everything the app needs offline is cached at install. CMaps (only needed
      // for some CJK PDFs) are cached the first time they are used.
      const files: string[] = []
      const walk = (dir: string) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, e.name)
          if (e.isDirectory()) walk(p)
          else files.push(path.relative(outDir, p).split(path.sep).join('/'))
        }
      }
      walk(outDir)
      const precache = files.filter(f => f !== 'sw.js' && !f.startsWith('pdfjs/cmaps/') && !/(^|\/)LICENSE/.test(f))
      const hash = crypto.createHash('sha256')
      for (const f of precache.sort()) hash.update(f).update(fs.readFileSync(path.join(outDir, f)))
      const version = `solaced-${pkg.version}-${hash.digest('hex').slice(0, 12)}`
      const sw = fs.readFileSync(new URL('./scripts/sw-template.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(['./', ...precache]))
      fs.writeFileSync(path.join(outDir, 'sw.js'), sw)
    },
  }
}
