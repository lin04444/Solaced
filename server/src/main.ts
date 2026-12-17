// Entry point: `npm run server`.
import { loadEnvFile, readConfig } from './config.js'
import { createApp } from './app.js'

loadEnvFile()
const config = readConfig()
const app = createApp({ config })
app.server.listen(config.port, config.host, () => {
  const p = app.commerce.providers
  console.log(`[solaced] service on http://${config.host}:${config.port} (${config.env})`)
  console.log(`[solaced] payments: ${p.default.label}${p.fallback ? ` — ${p.fallback}` : ''}; real payments disabled`)
  console.log(`[solaced] database: ${config.databasePath}`)
  if (config.syncEnabled) { app.sync.start(); console.log('[solaced] popularity sync: on (Open Library' + (app.sync.nyt.info.enabled ? ', NYT' : '') + ')') }
  else console.log('[solaced] popularity sync: off')
})
const stop = () => { app.sync.stop(); app.server.close(); app.db.close(); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
