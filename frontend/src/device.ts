// This computer as an attendance device.
// An Ed25519 key pair is generated inside the browser with a NON-EXTRACTABLE private key (it cannot be copied to
// another device, not even by the page itself) and kept in IndexedDB. Attendance calls are signed with it, so the
// server knows they come from this approved computer. Same signature scheme as the desktop app.
import { api, auth } from './api'

type Stored = { deviceId: string, key: CryptoKeyPair }
const DB = 'vc-device', STORE = 'keys'

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    const o = indexedDB.open(DB, 1)
    o.onupgradeneeded = () => o.result.createObjectStore(STORE)
    o.onerror = () => rej(o.error)
    o.onsuccess = () => { const tx = o.result.transaction(STORE, mode); const r = fn(tx.objectStore(STORE)); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) }
  })
}
const slot = () => 'org:' + (auth.org || '')
export const loadDevice = () => idb<Stored | undefined>('readonly', s => s.get(slot()))
const saveDevice = (v: Stored) => idb('readwrite', s => s.put(v, slot()))
export const forgetDevice = () => idb('readwrite', s => s.delete(slot()))

export const isMobile = () => /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent))

let ed: boolean | null = null
export async function supportsDeviceKeys() {
  if (ed !== null) return ed
  try { await crypto.subtle.generateKey({ name: 'Ed25519' } as any, false, ['sign', 'verify']); ed = true } catch { ed = false }
  return ed
}

export function describeComputer() {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Computer'
  return { name: `${browser} على ${os}`, os }
}

const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)))
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')

export async function registerThisComputer() {
  const key = await crypto.subtle.generateKey({ name: 'Ed25519' } as any, false, ['sign', 'verify']) as CryptoKeyPair
  const pub = await crypto.subtle.exportKey('raw', key.publicKey)
  const { name, os } = describeComputer()
  const d = await api('/api/v1/me/devices/browser', { body: { public_key: b64(pub), name, os } })
  await saveDevice({ deviceId: d.id, key })
  return d
}

export async function signedHeaders(method: string, path: string, body: string): Promise<Record<string, string>> {
  const st = await loadDevice()
  if (!st) return {}
  const ts = Math.floor(Date.now() / 1000).toString()
  const nonce = b64(crypto.getRandomValues(new Uint8Array(12)).buffer).replace(/[^A-Za-z0-9]/g, '')
  const digest = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))
  const msg = new TextEncoder().encode(`${method}\n${path}\n${ts}\n${nonce}\n${digest}`)
  const sig = await crypto.subtle.sign({ name: 'Ed25519' } as any, st.key.privateKey, msg)
  return { 'X-Device-Id': st.deviceId, 'X-Timestamp': ts, 'X-Nonce': nonce, 'X-Signature': b64(sig) }
}

/** Attendance call signed by this computer (when it is registered). */
export async function attend<T = any>(action: string, body: any = {}): Promise<T> {
  const path = `/api/v1/me/attendance/${action}`, text = JSON.stringify(body)
  return api<T>(path, { method: 'POST', text, headers: await signedHeaders('POST', path, text) })
}

/** Status of this computer: 'unsupported' | 'mobile' | 'none' | 'PENDING' | 'ACTIVE' | 'REVOKED' */
export async function thisComputerStatus(): Promise<{ status: string, device?: any }> {
  if (isMobile()) return { status: 'mobile' }
  if (!(await supportsDeviceKeys())) return { status: 'unsupported' }
  const st = await loadDevice()
  if (!st) return { status: 'none' }
  const mine = await api('/api/v1/me/devices')
  const d = mine.items.find((x: any) => x.id === st.deviceId)
  if (!d) { await forgetDevice(); return { status: 'none' } }
  return { status: d.status, device: d }
}
