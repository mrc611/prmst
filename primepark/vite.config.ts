import fs from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

const catalogPath = process.env.PRIMEPARK_CATALOG || '/private/tmp/park26/catalog.json'

function localCatalog(): Plugin {
  return {
    name: 'primepark-local-catalog',
    configureServer(server) {
      server.middlewares.use('/store/catalog.json', (req, res, next) => {
        if (req.method !== 'GET') return next()
        try {
          const data = fs.readFileSync(catalogPath)
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(data)
        } catch {
          res.statusCode = 404
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end('{"items":[]}')
        }
      })
    },
  }
}

export default defineConfig({
  base: '/primepark/',
  plugins: [localCatalog()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/primepark/ws': {
        target: 'ws://127.0.0.1:8843',
        ws: true,
      },
    },
  },
})
