// API client. Access token lives in memory; the refresh token is an HttpOnly cookie.
// The active organization is sent as X-Organization-Id; the server verifies membership on every request.
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) { super(message) }
}

let access: string | null = null
let orgId: string | null = localStorage.getItem('vc_org')
let refreshing: Promise<boolean> | null = null

export const auth = {
  get token() { return access },
  set token(t: string | null) { access = t },
  get org() { return orgId },
  set org(id: string | null) { orgId = id; if (id) localStorage.setItem('vc_org', id); else localStorage.removeItem('vc_org') },
}

export async function refresh(): Promise<boolean> {
  if (!refreshing) refreshing = (async () => {
    try {
      const r = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' })
      if (!r.ok) { access = null; return false }
      access = (await r.json()).access_token; return true
    } catch { return false } finally { setTimeout(() => (refreshing = null), 0) }
  })()
  return refreshing
}

type Opts = { method?: string, body?: any, org?: boolean, raw?: boolean, form?: FormData, headers?: Record<string, string>, text?: string }
export async function api<T = any>(path: string, o: Opts = {}, retry = true): Promise<T> {
  const headers: Record<string, string> = {}
  if (access) headers.authorization = `Bearer ${access}`
  if (o.org !== false && orgId) headers['X-Organization-Id'] = orgId
  let body: any
  if (o.form) body = o.form
  else if (o.text !== undefined) { headers['content-type'] = 'application/json'; body = o.text }
  else if (o.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(o.body) }
  if (o.headers) Object.assign(headers, o.headers)
  const r = await fetch(path, { method: o.method || (body ? 'POST' : 'GET'), headers, body, credentials: 'include' })
  if (r.status === 401 && retry && !path.includes('/auth/')) { if (await refresh()) return api(path, o, false) }
  if (o.raw) { if (!r.ok) throw new ApiError(r.status, 'HTTP_' + r.status, 'Request failed'); return r as any }
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null
  if (!r.ok) { const e = data?.error || {}; throw new ApiError(r.status, e.code || 'HTTP_' + r.status, e.message || 'Request failed', e.details) }
  return data
}

// ---- platform admin (separate token, separate audience)
let ptoken: string | null = sessionStorage.getItem('vc_ptoken')
export const platform = {
  get token() { return ptoken },
  set token(t: string | null) { ptoken = t; if (t) sessionStorage.setItem('vc_ptoken', t); else sessionStorage.removeItem('vc_ptoken') },
  async call<T = any>(path: string, o: { method?: string, body?: any } = {}): Promise<T> {
    const headers: Record<string, string> = {}
    if (ptoken) headers.authorization = `Bearer ${ptoken}`
    if (o.body !== undefined) headers['content-type'] = 'application/json'
    const r = await fetch('/platform/v1' + path, { method: o.method || (o.body ? 'POST' : 'GET'), headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined })
    const data = await r.json().catch(() => null)
    if (!r.ok) { const e = data?.error || {}; throw new ApiError(r.status, e.code || 'HTTP_' + r.status, e.message || 'Request failed') }
    return data
  },
}

export const ERR_AR: Record<string, string> = {
  INVALID_CREDENTIALS: 'البريد الإلكتروني أو كلمة المرور غير صحيحة', SEAT_LIMIT_REACHED: 'وصلت إلى الحد الأقصى لعدد الموظفين في باقتك',
  ALREADY_INVITED: 'توجد دعوة سارية لهذا البريد', ALREADY_MEMBER: 'هذا الشخص عضو في الشركة بالفعل', INVITATION_INVALID: 'رابط الدعوة لم يعد صالحاً',
  INVALID_TRANSITION: 'لا يمكن تنفيذ هذا الإجراء في حالتك الحالية', FORBIDDEN: 'ليست لديك صلاحية لهذا الإجراء', ORG_LOCKED: 'مساحة عمل الشركة معلّقة حالياً',
  EMAIL_EXISTS: 'هذا البريد لديه حساب بالفعل — سجّل الدخول لإضافة شركة أخرى', VALIDATION_ERROR: 'تحقق من الحقول المدخلة', RATE_LIMITED: 'محاولات كثيرة، حاول بعد قليل',
  DESK_TAKEN: 'هذا المكتب مخصص لموظف آخر', ROLE_ABOVE_OWN: 'لا يمكنك منح دور أعلى من دورك أو مساوٍ له', LAST_OWNER: 'لا يمكن تغيير آخر مالك للشركة',
  DOWNGRADE_BLOCKED: 'عدد الموظفين الحالي أكبر من حد الباقة المطلوبة', ALREADY_ON_PLAN: 'أنت مشترك في هذه الباقة بالفعل', NO_PENDING_REQUEST: 'لا يوجد طلب باقة معلّق', SUBSCRIPTION_INACTIVE: 'الاشتراك غير فعّال — اطلب باقة من صفحة الاشتراك', INVALID_APPEARANCE: 'تركيبة الشخصية غير صالحة', DEPARTMENT_LIMIT_REACHED: 'وصلت إلى حد الأقسام في باقتك',
  WEB_CLOCK_IN_DISABLED: 'شركتك تتطلب تطبيق سطح المكتب لتسجيل الدخول',
  DEVICE_REQUIRED: 'سجّل حضورك من كمبيوترك المعتمد: فعّل هذا الكمبيوتر أولاً من صفحة "حضوري وعملي"', MOBILE_NOT_ALLOWED: 'لا يمكن تسجيل الحضور من الموبايل. استخدم كمبيوتر العمل',
  DEVICE_PENDING_APPROVAL: 'هذا الجهاز بانتظار موافقة المدير', DEVICE_REVOKED: 'تم إلغاء اعتماد هذا الجهاز. فعّله من جديد', DEVICE_LIMIT: 'وصلت للحد الأقصى من الأجهزة. احذف جهازاً قديماً أولاً',
  DEVICE_EMPLOYEE_MISMATCH: 'هذا الجهاز مسجّل لموظف آخر', NETWORK_NOT_APPROVED: 'هذه الشبكة غير معتمدة لك. اطلب من مديرك اعتمادها، أو اتصل من شبكتك المعتادة',
  COUNTRY_NOT_ALLOWED: 'تسجيل الحضور غير مسموح من هذه الدولة', BAD_SIGNATURE: 'تعذّر التحقق من الجهاز. فعّل هذا الكمبيوتر من جديد', CLOCK_SKEW: 'ساعة جهازك غير مضبوطة. اضبط التاريخ والوقت تلقائياً', VERSION_CONFLICT: 'تم التعديل من مكان آخر، أعد التحميل', DESKS_ASSIGNED: 'بعض المكاتب المحذوفة مخصصة لموظفين',
  FEATURE_NOT_IN_PLAN: 'هذه الميزة غير متاحة في باقتك', OUT_OF_SCOPE: 'مدير القسم يدعو موظفين لقسمه فقط', NOT_FOUND: 'غير موجود',
}
export const errText = (e: any) => (e instanceof ApiError ? (ERR_AR[e.code] || e.message) : String(e?.message || e))
