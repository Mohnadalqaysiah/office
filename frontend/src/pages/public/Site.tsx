import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useSession } from '../../session'
import './site.css'

export const CONTACT = { company: 'MoshDev', country: 'الأردن', email: 'info@moshdev.com', phone: '+962779293992', wa: 'https://wa.me/962779293992' }

/** Adds .in to every .rv element when it scrolls into view (once). */
export function useReveal(dep?: any) {
  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce || !('IntersectionObserver' in window)) {
      const all = () => document.querySelectorAll('.rv:not(.in)').forEach(e => e.classList.add('in'))
      all(); const mo = new MutationObserver(all); mo.observe(document.body, { childList: true, subtree: true }); return () => mo.disconnect()
    }
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { threshold: 0.12, rootMargin: '0px 0px -30px 0px' })
    const seen = new WeakSet<Element>()
    const scan = () => document.querySelectorAll('.rv:not(.in)').forEach(e => { if (!seen.has(e)) { seen.add(e); io.observe(e) } })
    scan()
    const mo = new MutationObserver(scan); mo.observe(document.body, { childList: true, subtree: true })
    return () => { io.disconnect(); mo.disconnect() }
  }, [dep])
}

export function Logo({ inverse, animated, height = 42 }: { inverse?: boolean, animated?: boolean, height?: number }) {
  const src = inverse ? '/brand/injaz-logo-inverse.svg' : animated ? '/brand/injaz-logo-animated.svg' : '/brand/injaz-logo.svg'
  return <img src={src} alt="إنجاز Injaz" style={{ height, display: 'block' }} />
}

const NAV: [string, string][] = [['/#features', 'المزايا'], ['/#how', 'كيف تعمل'], ['/#pricing', 'الأسعار'], ['/about', 'من نحن'], ['/contact', 'تواصل معنا']]

export function SiteLayout({ children }: { children: ReactNode }) {
  const s = useSession(), loc = useLocation()
  const [scrolled, setScrolled] = useState(false), [open, setOpen] = useState(false)
  useEffect(() => { const f = () => setScrolled(scrollY > 8); f(); addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f) }, [])
  useEffect(() => {
    setOpen(false)
    if (loc.hash) {
      const id = loc.hash.slice(1); let tries = 0
      const go = () => { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth' }); else if (tries++ < 20) setTimeout(go, 50) }
      go(); return
    }
    scrollTo({ top: 0 })
  }, [loc.pathname, loc.hash])
  useReveal(loc.pathname)
  const auth = s.user ? <Link className="btn p" to="/app">مساحة العمل</Link> : <><Link className="btn ghost" to="/login">تسجيل الدخول</Link><Link className="btn p" to="/register">ابدأ مجاناً</Link></>
  return (
    <div className="site">
      <header className={'s-head' + (scrolled ? ' scrolled' : '')}>
        <div className="wrap">
          <Link to="/" className="s-logo" aria-label="إنجاز: الرئيسية"><Logo animated={loc.pathname === '/'} /></Link>
          <nav className="s-nav" aria-label="القائمة الرئيسية">{NAV.map(([to, l]) => to.startsWith('/#') ? <Link key={to} to={to}>{l}</Link> : <NavLink key={to} to={to}>{l}</NavLink>)}</nav>
          <div className="s-cta">{auth}</div>
          <button className="s-burger" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="القائمة">{open ? '✕' : '☰'}</button>
        </div>
        <nav className={'s-mnav' + (open ? ' open' : '')}>{NAV.map(([to, l]) => <Link key={to} to={to}>{l}</Link>)}<div className="row" style={{ marginTop: 8 }}>{auth}</div></nav>
      </header>
      <main>{children}</main>
      <footer className="s-foot">
        <div className="wrap">
          <div className="cols">
            <div><Logo inverse height={52} /><p style={{ marginTop: 14, lineHeight: 1.8, maxWidth: 320 }}>منصة عربية للحضور الذكي والمكتب الافتراضي والتواصل لفرق العمل عن بُعد. بلا كاميرات، وبلا مراقبة مخفية.</p></div>
            <div><h4>المنصة</h4><Link to="/#features">المزايا</Link><Link to="/#pricing">الأسعار</Link><Link to="/register">ابدأ تجربة مجانية</Link><Link to="/login">تسجيل الدخول</Link></div>
            <div><h4>إنجاز</h4><Link to="/about">من نحن</Link><Link to="/brand">هويتنا</Link><Link to="/contact">تواصل معنا</Link></div>
            <div><h4>قانوني</h4><Link to="/privacy">سياسة الخصوصية</Link><Link to="/terms">الشروط والأحكام</Link>
              <a href={`mailto:${CONTACT.email}`} className="ltr" style={{ textAlign: 'right' }}>{CONTACT.email}</a></div>
          </div>
          <div className="bottom"><span>© {new Date().getFullYear()} إنجاز — منصة من تطوير {CONTACT.company}، {CONTACT.country}.</span><span>صُمم وبُني بالعربية أولاً.</span></div>
        </div>
      </footer>
    </div>
  )
}

export function PageHero({ eyebrow, title, lead }: { eyebrow: string, title: ReactNode, lead?: ReactNode }) {
  return <section className="page-hero"><div className="wrap">
    <span className="eyebrow rv"><i />{eyebrow}</span>
    <h1 className="sec-title rv d1" style={{ fontSize: 'clamp(34px,5vw,60px)' }}>{title}</h1>
    {lead && <p className="lead rv d2">{lead}</p>}
  </div></section>
}
