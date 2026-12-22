// Forwards heart rates received over HTTP to VRChat OSC (/avatar/parameters/HR, Int). No dependencies.
const http = require('node:http')
const dgram = require('node:dgram')
const os = require('node:os')

const PORT = Number(process.env.PORT || 8787)
const OSC_HOST = process.env.OSC_HOST || '127.0.0.1'
const OSC_PORT = Number(process.env.OSC_PORT || 9000)
const ADDRESS = '/avatar/parameters/HR'

// OSC strings are NUL-terminated and padded with NULs to a multiple of four bytes
function oscString(s) {
  const buf = Buffer.alloc((Math.floor(Buffer.byteLength(s) / 4) + 1) * 4)
  buf.write(s)
  return buf
}

function oscInt(address, value) {
  const arg = Buffer.alloc(4)
  arg.writeInt32BE(value)
  return Buffer.concat([oscString(address), oscString(',i'), arg])
}

const log = (msg) => console.log(`${new Date().toLocaleString('sv-SE')} ${msg}`)
const udp = dgram.createSocket('udp4')
let last = null

const server = http.createServer((req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }

  if (req.method === 'GET' && req.url === '/health') {
    log(`health check from ${req.socket.remoteAddress}`)
    return reply(200, { ok: true, last })
  }
  if (req.method !== 'POST' || req.url !== '/hr')
    return reply(404, { ok: false })
  // Accept JSON only, so that other web sites cannot post with a "simple" browser request
  if (!String(req.headers['content-type']).startsWith('application/json')) {
    return reply(415, {
      ok: false,
      error: 'content-type must be application/json',
    })
  }

  let body = ''
  req.on('data', (chunk) => {
    body += chunk
    if (body.length > 1024) req.destroy()
  })
  req.on('end', () => {
    let data
    try {
      data = JSON.parse(body)
    } catch {
      data = null
    }
    const hr = data?.hr
    if (!Number.isInteger(hr) || hr <= 0 || hr >= 255) {
      log(`rejected: ${JSON.stringify(body)}`)
      return reply(400, {
        ok: false,
        error: 'hr must be an integer from 1 to 254',
      })
    }
    // Anything else would be echoed to the log and can even throw when formatted
    const ts = Number.isSafeInteger(data.ts) ? data.ts : null
    udp.send(oscInt(ADDRESS, hr), OSC_PORT, OSC_HOST, (err) => {
      if (err) {
        log(`OSC send failed: ${err.message}`)
        return reply(502, { ok: false, error: 'osc send failed' })
      }
      last = { hr, ts, receivedAt: new Date().toISOString() }
      log(`hr=${hr} ts=${ts ?? '-'}`)
      reply(200, { ok: true })
    })
  })
})

server.listen(PORT, () => {
  const { port } = server.address()
  log(`listening on :${port} -> osc ${OSC_HOST}:${OSC_PORT}`)
  // Candidates for the URL to enter on the phone
  for (const a of Object.values(os.networkInterfaces()).flat()) {
    if (a.family === 'IPv4' && !a.internal)
      log(`LAN URL: http://${a.address}:${port}/hr`)
  }
})
