import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'
import { readFileSync, readdirSync } from 'node:fs'

// Surfaced as the build string on the sign-in page. Falls back to '' so the
// suffix can be omitted entirely when there is nothing meaningful to show.
const pkgVersion: string =
  JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
    .version ?? ''

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(
      process.env.VITE_BUILD_ID ??
        process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ??
        pkgVersion,
    ),
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'pdf-review-resources',
      configureServer(server) {
        server.middlewares.use('/pdfjs', (req, res, next) => {
          const match = req.url?.match(
            /^\/(cmaps|standard_fonts|wasm)\/([a-zA-Z0-9_.-]+)$/,
          )
          if (!match) return next()
          try {
            const body = readFileSync(
              new URL(
                `./node_modules/pdfjs-dist/${match[1]}/${match[2]}`,
                import.meta.url,
              ),
            )
            res.setHeader(
              'Content-Type',
              match[2].endsWith('.wasm')
                ? 'application/wasm'
                : match[2].endsWith('.js')
                  ? 'text/javascript'
                  : 'application/octet-stream',
            )
            res.end(body)
          } catch {
            next()
          }
        })
      },
      generateBundle() {
        for (const dir of ['cmaps', 'standard_fonts', 'wasm'])
          for (const name of readdirSync(
            new URL(`./node_modules/pdfjs-dist/${dir}/`, import.meta.url),
          ))
            if (!/\.map$/.test(name))
              this.emitFile({
                type: 'asset',
                fileName: `pdfjs/${dir}/${name}`,
                source: readFileSync(
                  new URL(
                    `./node_modules/pdfjs-dist/${dir}/${name}`,
                    import.meta.url,
                  ),
                ),
              })
      },
    },
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: { port: 5173 },
})
