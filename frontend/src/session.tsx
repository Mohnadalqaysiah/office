import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, auth, refresh } from './api'

export type Org = { id: string, name: string, slug: string, logo: string | null, status: string, role: string, role_name: string, demo: boolean }
export type Ctx = { organization: any, role: string, permissions: string[], department_scope: string[], department_scoped: string[], membership_id: string,
  employee_id: string | null, user: { id: string, full_name: string, email: string }, entitlements: any, policy_ack_required: boolean }

type S = {
  ready: boolean, user: any | null, orgs: Org[], ctx: Ctx | null,
  can: (p: string) => boolean,
  login: (email: string, password: string) => Promise<void>,
  adopt: (token: string, orgId?: string) => Promise<void>,
  logout: () => Promise<void>,
  switchOrg: (id: string) => Promise<void>,
  reload: () => Promise<void>,
}
const Sx = createContext<S>(null as any)
export const useSession = () => useContext(Sx)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [user, setUser] = useState<any>(null)
  const [orgs, setOrgs] = useState<Org[]>([])
  const [ctx, setCtx] = useState<Ctx | null>(null)

  const load = useCallback(async () => {
    if (!auth.token && !(await refresh())) { setUser(null); setOrgs([]); setCtx(null); return }
    const me = await api('/api/v1/me/organizations', { org: false })
    setUser(me.user); setOrgs(me.organizations)
    const ids = me.organizations.map((o: Org) => o.id)
    if (!auth.org || !ids.includes(auth.org)) auth.org = ids.length === 1 ? ids[0] : null
    if (auth.org) { try { setCtx(await api('/api/v1/me/context')) } catch { setCtx(null) } } else setCtx(null)
  }, [])

  useEffect(() => { load().finally(() => setReady(true)) }, [load])

  const value: S = {
    ready, user, orgs, ctx,
    can: (p) => !!ctx?.permissions.includes(p),
    login: async (email, password) => { const r = await api('/api/v1/auth/login', { body: { email, password }, org: false }); auth.token = r.access_token; await load() },
    adopt: async (token, orgId) => { auth.token = token; if (orgId) auth.org = orgId; await load() },
    logout: async () => { await api('/api/v1/auth/logout', { method: 'POST', org: false }).catch(() => {}); auth.token = null; auth.org = null; setUser(null); setOrgs([]); setCtx(null) },
    switchOrg: async (id) => { auth.org = id; setCtx(null); setCtx(await api('/api/v1/me/context')) },
    reload: load,
  }
  return <Sx.Provider value={value}>{children}</Sx.Provider>
}
