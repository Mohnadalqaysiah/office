import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useSession } from '../../session'
import { useComm } from '../../comm/CommProvider'

export default function Shell() {
  const s = useSession(), nav = useNavigate(), loc = useLocation(), comm = useComm()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [loc.pathname])
  const o = s.ctx!.organization
  const items: [string, string, string | null][] = [
    ['/office', 'المكتب الافتراضي ثلاثي الأبعاد', 'office.view'],
    ['/app', 'نظرة عامة', 'reports.view'],
    ['/app/me', 'حضوري وعملي', 'self.attendance'],
    ['/app/chat', 'المحادثات', 'comm.chat'],
    ['/app/meetings', 'الاجتماعات الصوتية', 'comm.meeting.join'],
    ['/app/avatar', 'شخصيتي (استوديو)', 'self.avatar'],
    ['/app/devices', 'أجهزتي وتطبيق الحضور', 'self.devices'],
  ]
  const admin: [string, string, string | null][] = [
    ['/app/employees', 'الموظفون والدعوات', 'employees.view'],
    ['/app/departments', 'الأقسام', 'departments.manage'],
    ['/app/attendance', 'تقارير الحضور', 'attendance.view'],
    ['/app/security', 'الأجهزة والأمان', 'devices.manage'],
    ['/app/policies', 'السياسات والدوام', 'monitoring.configure'],
    ['/app/subscription', 'الاشتراك', 'subscription.view'],
    ['/app/settings', 'إعدادات الشركة', 'organization.manage'],
    ['/app/audit', 'سجل التدقيق', 'audit.view'],
  ]
  const vis = (l: [string, string, string | null][]) => l.filter(([, , p]) => !p || s.can(p))
  const badge = (to: string) => to === '/app/chat' && comm.unread > 0 ? <span className="badge" style={{ marginInlineStart: 'auto' }}>{comm.unread}</span>
    : to === '/app/meetings' && comm.meeting.roomId ? <span className="dot" style={{ background: 'var(--teal)', marginInlineStart: 'auto' }} /> : null
  const link = ([to, label]: [string, string, string | null]) => <NavLink key={to} to={to} end={to === '/app'} className={({ isActive }) => 'nav' + (isActive ? ' active' : '')} style={{ display: 'flex', alignItems: 'center' }}>{label}{badge(to)}</NavLink>
  return (
    <div className="shell">
      <aside className={'side' + (open ? ' open' : '')}>
        <div className="brand">
          {o.logo ? <img src={o.logo} alt="" /> : <span className="lg">{o.name[0]}</span>}
          <div style={{ lineHeight: 1.25 }}><b>{o.name}</b><div className="mute small">{s.ctx!.role === 'COMPANY_OWNER' ? 'مالك الشركة' : s.orgs.find(x => x.id === o.id)?.role_name}</div></div>
        </div>
        {o.settings?.demo && <div style={{ padding: '0 8px 8px' }}><span className="demo-badge">شركة تجريبية — بيانات وهمية</span></div>}
        {vis(items).map(link)}
        {vis(admin).length > 0 && <div className="sec">الإدارة</div>}
        {vis(admin).map(link)}
        <div style={{ marginTop: 'auto', paddingTop: 16, display: 'grid', gap: 6 }}>
          {s.orgs.length > 1 && <select aria-label="تبديل الشركة" value={o.id} onChange={async e => { await s.switchOrg(e.target.value); nav('/app') }}>{s.orgs.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
          <div className="mute small" style={{ padding: '0 6px' }}>{s.user?.full_name}<br /><span className="ltr">{s.user?.email}</span></div>
          <button className="btn s ghost" onClick={async () => { await s.logout(); nav('/') }}>تسجيل الخروج</button>
          <a href="/" target="_blank" rel="noreferrer" className="powered" aria-label="مدعوم من إنجاز"><span>مدعوم من</span><img src="/brand/injaz-logo-inverse.svg" alt="إنجاز" /></a>
        </div>
      </aside>
      <div style={{ minWidth: 0 }}>
        <div className="mobile-top"><button className="btn s" onClick={() => setOpen(!open)} aria-label="القائمة">☰{comm.unread > 0 && <span className="badge">{comm.unread}</span>}</button><b>{o.name}</b><button className="btn s p" style={{ marginInlineStart: 'auto' }} onClick={() => nav('/office')}>المكتب 3D</button></div>
        {open && <div className="overlay" style={{ zIndex: 45, background: 'rgba(0,0,0,.4)' }} onClick={() => setOpen(false)} />}
        <main className="main"><Outlet /></main>
      </div>
    </div>
  )
}
