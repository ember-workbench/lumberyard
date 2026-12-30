import { classicEmberSupport, ember, extensions } from '@embroider/vite'
import { babel } from '@rollup/plugin-babel'
import { defineConfig } from 'vite'

// The gateway of the host: the server of Lumberyard is behind the prefix /api/lumberyard.
const PREFIX = '/api/lumberyard'
const proxy = {
  [PREFIX]: {
    target: process.env.KB_SERVER ?? 'http://127.0.0.1:8787',
    changeOrigin: false,
    ws: true,
    rewrite: path => path.slice(PREFIX.length),
  },
}

export default defineConfig({
  plugins: [classicEmberSupport(), ember(), babel({ babelHelpers: 'runtime', extensions })],
  server: { proxy },
  preview: { proxy },
})
