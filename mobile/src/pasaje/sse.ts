// Server-Sent Events for the driver's live list (notifier GET /driver/:unit/stream). React Native has no EventSource and
// its fetch has no streaming body, but its XMLHttpRequest exposes the growing responseText on progress events (the
// approach of react-native-sse), so this small client needs no extra native dependency.
export interface SseMessage {
  event: string
  data: string
  id?: string
}

/** Incremental parser (text/event-stream): feed chunks, get complete messages. Comments (": ping") are ignored. */
export function createSseParser(onMessage: (m: SseMessage) => void) {
  let buf = ''
  let event = ''
  let data: string[] = []
  let id: string | undefined
  const dispatch = () => {
    if (data.length) onMessage({ event: event || 'message', data: data.join('\n'), ...(id !== undefined ? { id } : {}) })
    event = ''
    data = []
  }
  return (chunk: string) => {
    buf += chunk
    let nl: number
    while ((nl = buf.search(/\r\n|\r|\n/)) >= 0) {
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + (buf.startsWith('\r\n', nl) ? 2 : 1))
      if (line === '') {
        dispatch()
        continue
      }
      if (line.startsWith(':')) continue
      const i = line.indexOf(':')
      const field = i < 0 ? line : line.slice(0, i)
      const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
      else if (field === 'id') id = value
    }
  }
}

interface XhrLike {
  open(method: string, url: string): void
  setRequestHeader(k: string, v: string): void
  send(): void
  abort(): void
  readyState: number
  status: number
  responseText: string
  onprogress: (() => void) | null
  onreadystatechange: (() => void) | null
  onerror: (() => void) | null
}

export interface SseHandle {
  close(): void
}

/**
 * Keeps one SSE connection open with reconnect (2 s, then backoff to 15 s). onStatus reports "conectado" / "reconectando"
 * so the driver screen can say honestly whether it is live.
 */
export function connectSse(
  url: string,
  handlers: { onMessage: (m: SseMessage) => void; onStatus?: (s: 'conectando' | 'conectado' | 'reconectando') => void },
  makeXhr: () => XhrLike = () => new XMLHttpRequest() as unknown as XhrLike,
): SseHandle {
  let closed = false
  let xhr: XhrLike | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let delay = 2000
  const open = () => {
    if (closed) return
    handlers.onStatus?.('conectando')
    const x = makeXhr()
    xhr = x
    let seen = 0
    const parse = createSseParser(handlers.onMessage)
    const pump = () => {
      const t = x.responseText ?? ''
      if (t.length > seen) {
        if (seen === 0) {
          delay = 2000
          handlers.onStatus?.('conectado')
        }
        parse(t.slice(seen))
        seen = t.length
      }
    }
    const retry = () => {
      if (closed || xhr !== x) return
      xhr = null
      handlers.onStatus?.('reconectando')
      timer = setTimeout(open, delay)
      delay = Math.min(delay * 2, 15_000)
    }
    x.onprogress = pump
    x.onreadystatechange = () => {
      if (x.readyState === 3) pump()
      if (x.readyState === 4) {
        pump()
        retry()
      }
    }
    x.onerror = retry
    x.open('GET', url)
    x.setRequestHeader('Accept', 'text/event-stream')
    x.setRequestHeader('Cache-Control', 'no-cache')
    x.send()
  }
  open()
  return {
    close() {
      closed = true
      if (timer) clearTimeout(timer)
      const x = xhr
      xhr = null
      x?.abort()
    },
  }
}
