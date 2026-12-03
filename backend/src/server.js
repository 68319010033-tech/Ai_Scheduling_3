import { createApp } from './app.js'
import { getConfig } from './config.js'

const config = getConfig()
const app = createApp(config)

const host = process.env.HOST || '0.0.0.0'
app.listen(config.port, host, () => {
  console.log(
    `[backend] listening on http://${host}:${config.port} (adapter=${config.dbAdapter}, origin=${config.appOrigin})`
  )
})
