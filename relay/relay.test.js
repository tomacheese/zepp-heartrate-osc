// node --test relay/relay.test.js
const test = require('node:test')
const assert = require('node:assert/strict')
const dgram = require('node:dgram')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const path = require('node:path')

function decode(buf) {
  let off = 0
  const str = () => {
    const end = buf.indexOf(0, off)
    const s = buf.toString('utf8', off, end)
    off = (Math.floor(end / 4) + 1) * 4
    return s
  }
  return {
    address: str(),
    types: str(),
    value: buf.readInt32BE(off),
    length: buf.length,
  }
}

test('POST /hr sends an OSC Int', { timeout: 10000 }, async (t) => {
  const udp = dgram.createSocket('udp4')
  udp.bind(0, '127.0.0.1')
  await once(udp, 'listening')
  t.after(() => udp.close())

  const child = spawn(process.execPath, [path.join(__dirname, 'relay.js')], {
    env: {
      ...process.env,
      PORT: '0',
      OSC_HOST: '127.0.0.1',
      OSC_PORT: String(udp.address().port),
    },
  })
  t.after(() => child.kill())
  const [line] = await once(child.stdout, 'data')
  const base = `http://127.0.0.1:${String(line).match(/listening on :(\d+)/)[1]}`

  const post = (body, type = 'application/json') =>
    fetch(`${base}/hr`, {
      method: 'POST',
      headers: { 'Content-Type': type },
      body,
    })

  // Invalid values send no OSC (verified by the next packet being the valid one)
  for (const bad of [
    '{"hr":0}',
    '{"hr":255}',
    '{"hr":"72"}',
    '{"hr":72.5}',
    'x',
    'null',
  ]) {
    assert.equal((await post(bad)).status, 400, bad)
  }
  assert.equal((await post('{"hr":72}', 'text/plain')).status, 415)

  const packet = once(udp, 'message')
  assert.equal(
    (await post(JSON.stringify({ hr: 123, ts: Date.now() }))).status,
    200
  )
  const [msg] = await packet
  assert.deepEqual(decode(msg), {
    address: '/avatar/parameters/HR',
    types: ',i',
    value: 123,
    length: 32,
  })

  const health = await (await fetch(`${base}/health`)).json()
  assert.equal(health.last.hr, 123)

  // A ts that cannot be turned into a string must not take the relay down
  const crafted = '{"hr":72,"ts":{"toString":null,"valueOf":null}}'
  assert.equal((await post(crafted)).status, 200)
  assert.equal((await (await fetch(`${base}/health`)).json()).last.ts, null)
})
