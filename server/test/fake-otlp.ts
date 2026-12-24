// A fake OTLP/HTTP receiver (the OTel Collector) for the tests of Benchdog Observe. It keeps each
// request body as text (to look for a secret) and gives the spans and the log records of the
// OTLP JSON bodies.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

type OtlpValue = {
  stringValue?: string
  intValue?: string | number
  boolValue?: boolean
  doubleValue?: number
}
type OtlpAttribute = { key: string; value: OtlpValue }

/** The attributes of an OTLP record as a plain object. */
export function attributesOf(list: OtlpAttribute[] | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const { key, value } of list ?? [])
    out[key] = value.stringValue ?? value.intValue ?? value.boolValue ?? value.doubleValue
  return out
}

export interface ReceivedSpan {
  name: string
  traceId: string
  attributes: Record<string, unknown>
  resource: Record<string, unknown>
  events: { name: string; attributes: Record<string, unknown> }[]
}

export interface ReceivedLog {
  body: unknown
  attributes: Record<string, unknown>
  resource: Record<string, unknown>
}

export interface FakeOtlp {
  url: string
  /** Each request body, as text, in order. */
  bodies: string[]
  spans(): ReceivedSpan[]
  logs(): ReceivedLog[]
  /** Waits until `check` gives true. Fails after `ms`. */
  until(what: string, check: () => boolean, ms?: number): Promise<void>
  close(): Promise<void>
}

interface TracesBody {
  resourceSpans?: {
    resource?: { attributes?: OtlpAttribute[] }
    scopeSpans?: {
      spans?: {
        name: string
        traceId: string
        attributes?: OtlpAttribute[]
        events?: { name: string; attributes?: OtlpAttribute[] }[]
      }[]
    }[]
  }[]
}

interface LogsBody {
  resourceLogs?: {
    resource?: { attributes?: OtlpAttribute[] }
    scopeLogs?: {
      logRecords?: { body?: OtlpValue; attributes?: OtlpAttribute[] }[]
    }[]
  }[]
}

export async function fakeOtlp(): Promise<FakeOtlp> {
  const bodies: string[] = []
  const spans: ReceivedSpan[] = []
  const logs: ReceivedLog[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      bodies.push(text)
      try {
        if (req.url === '/v1/traces') {
          const body = JSON.parse(text) as TracesBody
          for (const rs of body.resourceSpans ?? []) {
            const resource = attributesOf(rs.resource?.attributes)
            for (const ss of rs.scopeSpans ?? [])
              for (const s of ss.spans ?? [])
                spans.push({
                  name: s.name,
                  traceId: s.traceId,
                  attributes: attributesOf(s.attributes),
                  resource,
                  events: (s.events ?? []).map(e => ({
                    name: e.name,
                    attributes: attributesOf(e.attributes),
                  })),
                })
          }
        } else if (req.url === '/v1/logs') {
          const body = JSON.parse(text) as LogsBody
          for (const rl of body.resourceLogs ?? []) {
            const resource = attributesOf(rl.resource?.attributes)
            for (const sl of rl.scopeLogs ?? [])
              for (const l of sl.logRecords ?? [])
                logs.push({
                  body: l.body?.stringValue,
                  attributes: attributesOf(l.attributes),
                  resource,
                })
          }
        }
      } catch {
        // A body that is not JSON stays in `bodies` only.
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{}')
    })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    bodies,
    spans: () => [...spans],
    logs: () => [...logs],
    async until(what, check, ms = 10_000) {
      const end = Date.now() + ms
      while (!check()) {
        if (Date.now() > end) throw new Error(`the receiver got no ${what} in ${ms} ms`)
        await new Promise(done => setTimeout(done, 50))
      }
    },
    close: () =>
      new Promise<void>(done => {
        server.close(() => done())
        server.closeAllConnections()
      }),
  }
}
