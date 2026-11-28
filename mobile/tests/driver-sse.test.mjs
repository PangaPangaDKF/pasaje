// Driver mode: SSE parsing (notifier frames), the XHR-based client with reconnect, the card texts, de-duplication.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { fareCard, haceText, mergeFares, NOTIFICATION_TITLE } from '../src/pasaje/driver.ts'
import { connectSse, createSseParser } from '../src/pasaje/sse.ts'

const frame = (p) => `id: ${p.key}\nevent: pasaje\ndata: ${JSON.stringify(p)}\n\n`

test('SSE parser: notifier frames split anywhere, comments and hello ignored by the caller', () => {
  const got = []
  const feed = createSseParser((m) => got.push(m))
  const p = { key: 'sig:0', unit_name: 'Unidad 14', fares: '1', fares_text: '1 pasaje' }
  const text = `event: hello\ndata: {"unit":"X"}\n\n: ping\n\n${frame(p)}`
  for (let i = 0; i < text.length; i += 7) feed(text.slice(i, i + 7))
  assert.equal(got.length, 2)
  assert.equal(got[0].event, 'hello')
  assert.equal(got[1].event, 'pasaje')
  assert.equal(got[1].id, 'sig:0')
  assert.deepEqual(JSON.parse(got[1].data), p)
  const crlf = []
  createSseParser((m) => crlf.push(m))('data: a\r\ndata: b\r\n\r\n')
  assert.deepEqual(crlf, [{ event: 'message', data: 'a\nb' }])
})

function fakeXhrFactory() {
  const made = []
  const factory = () => {
    const x = {
      readyState: 0,
      status: 0,
      responseText: '',
      onprogress: null,
      onreadystatechange: null,
      onerror: null,
      headers: {},
      open(m, u) { this.url = u },
      setRequestHeader(k, v) { this.headers[k] = v },
      send() {},
      abort() { this.aborted = true },
      push(t) { this.responseText += t; this.readyState = 3; this.onprogress?.() },
      end() { this.readyState = 4; this.onreadystatechange?.() },
    }
    made.push(x)
    return x
  }
  return { factory, made }
}

test('SSE client: streams events, reports status, reconnects after the server closes, close() stops it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { factory, made } = fakeXhrFactory()
  const events = []
  const status = []
  const h = connectSse('http://n/driver/14/stream', { onMessage: (m) => events.push(m), onStatus: (s) => status.push(s) }, factory)
  assert.equal(made.length, 1)
  assert.equal(made[0].url, 'http://n/driver/14/stream')
  assert.equal(made[0].headers.Accept, 'text/event-stream')
  made[0].push(frame({ key: 'a' }))
  made[0].push(frame({ key: 'b' }).slice(0, 10))
  made[0].push(frame({ key: 'b' }).slice(10))
  assert.deepEqual(events.map((e) => JSON.parse(e.data).key), ['a', 'b'])
  made[0].end()
  assert.equal(status.at(-1), 'reconectando')
  t.mock.timers.tick(2000)
  assert.equal(made.length, 2, 'reconnected')
  made[1].push(frame({ key: 'c' }))
  assert.equal(status.at(-1), 'conectado')
  assert.equal(events.length, 3)
  h.close()
  assert.ok(made[1].aborted)
  made[1].end()
  t.mock.timers.tick(30_000)
  assert.equal(made.length, 2, 'no reconnect after close()')
})

test('driver card + notification title + "hace N s"', () => {
  assert.equal(NOTIFICATION_TITLE('14'), 'Pasaje recibido · Unidad 14')
  assert.equal(NOTIFICATION_TITLE('Unidad 14'), 'Pasaje recibido · Unidad 14')
  const c = fareCard({ key: 'k', signature: 's', unit: 'u', unit_name: 'Unidad 14', fares: '1', fares_text: '1 pasaje', amount_usdc: '0,198', rider: 'Ab12…xY9z' }, '14')
  assert.equal(c.title, 'Pasaje recibido · Unidad 14')
  assert.equal(c.detail, '1 pasaje · 0,198 USDC · pasajero Ab12…xY9z')
  assert.equal(fareCard({ key: 'k', signature: 's', unit: 'u', fares: 2 }, '14').detail, '2 pasajes')
  const now = Date.parse('2026-11-28T12:00:10Z')
  assert.equal(haceText('2026-11-28T12:00:08Z', now), 'hace 2 s')
  assert.equal(haceText('2026-11-28T11:57:10Z', now), 'hace 3 min')
  assert.equal(haceText('2026-11-28T10:00:10Z', now), 'hace 2 h')
  assert.equal(haceText(undefined, now), '')
})

test('mergeFares: newest first, unique by key, reports only new keys', () => {
  const a = { key: 'a', confirmed_at: '2026-11-28T12:00:00Z' }
  const b = { key: 'b', confirmed_at: '2026-11-28T12:00:05Z' }
  const [l1, n1] = mergeFares([], [a])
  const [l2, n2] = mergeFares(l1, [a, b, { nokey: 1 }])
  assert.deepEqual(n1, ['a'])
  assert.deepEqual(n2, ['b'])
  assert.deepEqual(l2.map((e) => e.key), ['b', 'a'])
})
