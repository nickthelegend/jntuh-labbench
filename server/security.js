import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { isIPv4 } from 'node:net'
import { check, InputError, sections } from './domain.js'
const derive = promisify(scrypt)

export function privateHost(name) {
  if (['mongo', 'localhost', 'judge0', '[::1]'].includes(name) || name.endsWith('.internal')) return true
  if (!isIPv4(name)) return false
  const [a, b] = name.split('.').map(Number)
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
}

export function verifyCampus(env) {
  check(!env.VERCEL, 'Campus deployments require the university server.', 503)
  check(env.MONGODB_URI?.startsWith('mongodb://') && privateHost(new URL(env.MONGODB_URI).hostname),
    'Set a private university MongoDB URI.', 503)
  check(env.LAB_ORIGIN?.startsWith('https://') && new URL(env.LAB_ORIGIN).origin === env.LAB_ORIGIN,
    'Set the HTTPS origin of the campus lab.', 503)
}

// Startup checks for a real installation, on top of the per-request checks above.
export function verifyDeployment(env) {
  verifyCampus(env)
  const mongo = new URL(env.MONGODB_URI)
  check(mongo.username && mongo.password && !mongo.password.includes('REPLACE'), 'MongoDB must require a username and password.', 503)
  check(!/demo/i.test(env.LAB_DB || ''), 'Do not use a demo database for campus records.', 503)
  check(!env.JUDGE0_URL || env.JUDGE0_TOKEN?.length >= 24, 'Set a JUDGE0_TOKEN of at least 24 characters.', 503)
  const missing = []
  if (!env.JUDGE0_URL) missing.push('JUDGE0_URL is empty: Run and Submit are unavailable.')
  if (!hex(env.SEB_CONFIG_KEY)) missing.push('SEB_CONFIG_KEY is not set: exams cannot be started.')
  return missing
}

export const digest = value => createHash('sha256').update(value).digest('hex')
export const token = () => randomBytes(32).toString('hex')
const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)
function matches(url, key, header) {
  return hex(key) && hex(header) && timingSafeEqual(Buffer.from(digest(url + key.toLowerCase()), 'hex'), Buffer.from(header, 'hex'))
}

export function examReady(req, env) {
  const url = env.LAB_ORIGIN + req.url
  if (!matches(url, env.SEB_CONFIG_KEY, req.headers['x-safeexambrowser-configkeyhash'])) return false
  return !env.SEB_BROWSER_KEYS || env.SEB_BROWSER_KEYS.split(',').some(key =>
    matches(url, key.trim(), req.headers['x-safeexambrowser-requesthash']))
}

// Each hash needs 32 MiB. Bound the line so a login flood cannot exhaust the server.
let hashing = 0
async function hash(password, salt) {
  if (hashing >= 150) throw new InputError('Sign-in is busy. Please retry in a few seconds.', 503)
  hashing++
  try { return await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }) }
  finally { hashing-- }
}
export const publicUser = ({id, role, section, name}) => ({id, role, section, name})
// Ambiguous characters are left out because students copy these from paper.
const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
export const temporaryPassword = () => Array.from({ length:4 }, () =>
  Array.from({ length:4 }, () => alphabet[randomInt(alphabet.length)]).join('')).join('-')
export async function credentials(password) {
  const salt = token()
  return { salt, credential:(await hash(password, salt)).toString('hex') }
}
export async function provision(user) {
  check(user && typeof user.id === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(user.id), 'Invalid ID.')
  check(typeof user.name === 'string' && user.name.trim() && user.name.length <= 80, 'Invalid name.')
  check(['student', 'faculty', 'coordinator'].includes(user.role), 'Invalid role.')
  check(sections.includes(user.section), 'Invalid section.')
  check(typeof user.password === 'string' && user.password.length >= 14 && user.password.length <= 256,
    'Use a unique passphrase of 14 to 256 characters.')
  return { ...publicUser(user), _id: user.id, ...await credentials(user.password) }
}

export async function authenticate(account, password) {
  check(typeof password === 'string' && password.length <= 256, 'Invalid ID or password.', 401)
  const candidate = await hash(password, account?.salt || token())
  check(account && !account.disabled && timingSafeEqual(candidate, Buffer.from(account.credential, 'hex')),
    'Invalid ID or password.', 401)
  return publicUser(account)
}
