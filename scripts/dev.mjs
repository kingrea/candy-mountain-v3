// `pnpm dev`: starts the apps' dev servers, moving the daemon and the web app to the next free port when their default is
// taken (another platform product, such as Echelon Hub, also defaults to 4310 and 4300). A port set in the environment is
// used as given. The chosen ports reach both apps, so the web app's proxy finds the daemon and links name the right origin.
import { spawn } from 'node:child_process'
import net from 'node:net'

const DEFAULT_DAEMON_PORT = 4310
const DEFAULT_WEB_PORT = 4300
const ATTEMPTS = 50

const env = { ...process.env }
const daemonHost = env.CRAB_DAEMON_HOST || '127.0.0.1'
const webHost = env.NUXT_HOST || '127.0.0.1'

/** Something answers on host:port. */
function answers(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    socket.setTimeout(500)
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('timeout', () => { socket.destroy(); resolve(false) })
    socket.once('error', () => resolve(false))
  })
}

/** host:port can be bound now. Node sets SO_REUSEADDR, so on macOS this alone misses a wildcard listener; `answers` covers that. */
function bindable(host, port) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen({ host, port, exclusive: true }, () => server.close(() => resolve(true)))
  })
}

async function freePort(host, start, taken) {
  for (let port = start; port < start + ATTEMPTS; port++) {
    if (taken.has(port)) continue
    if (!(await answers(host, port)) && (await bindable(host, port))) return port
  }
  throw new Error(`No free port on ${host} from ${start} to ${start + ATTEMPTS - 1}. Set the port yourself and start again.`)
}

const taken = new Set()
const chosen = []

async function resolvePort(name, host, fallback, label) {
  if (env[name]) {
    taken.add(Number(env[name]))
    return Number(env[name])
  }
  const port = await freePort(host, fallback, taken)
  taken.add(port)
  env[name] = String(port)
  if (port !== fallback) chosen.push(`${label} ${fallback} is taken, using ${port}`)
  return port
}

await resolvePort('CRAB_DAEMON_PORT', daemonHost, DEFAULT_DAEMON_PORT, 'daemon port')
const webPort = await resolvePort('NUXT_PORT', webHost, DEFAULT_WEB_PORT, 'web port')
// The daemon builds notification and issue links from this; keep it on the web app's actual port unless it was set.
env.CRAB_WEB_URL ||= `http://${webHost === '0.0.0.0' ? '127.0.0.1' : webHost}:${webPort}`

for (const line of chosen) console.log(`[dev] ${line}`)
console.log(`[dev] daemon http://${daemonHost}:${env.CRAB_DAEMON_PORT}, web ${env.CRAB_WEB_URL}`)

const child = spawn('pnpm', ['--parallel', '--filter', './apps/*', 'dev', ...process.argv.slice(2)], { env, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
