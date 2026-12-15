// `npm start`: the server with the settings of the environment (README.md has the table).
// Benchdog Observe starts first (KB_OTLP_ENDPOINT): it patches `http` and `pg` when they load, so
// the server modules load after it.
import { observeFromEnv } from './observe.ts'

const observe = await observeFromEnv(process.env)
const { start } = await import('./serve.ts')
start({ observe })
