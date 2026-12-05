import { useNavigate } from 'react-router-dom'
import { useSession } from '../session'

export default function OrgPicker() {
  const s = useSession(), nav = useNavigate()
  return (
    <div className="pub"><div className="card authcard">
      <h1>اختر مساحة العمل</h1>
      <p className="mute">حسابك ({s.user?.email}) عضو في {s.orgs.length} {s.orgs.length === 1 ? 'شركة' : 'شركات'}.</p>
      {s.orgs.length === 0 && <div className="ok">لست عضواً في أي شركة بعد. اطلب دعوة من شركتك، أو <a href="/register">سجّل شركة جديدة</a>.</div>}
      <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
        {s.orgs.map(o => (
          <button key={o.id} className="btn" style={{ justifyContent: 'flex-start', padding: 12 }} disabled={o.status !== 'ACTIVE' && o.role !== 'COMPANY_OWNER'}
            onClick={async () => { await s.switchOrg(o.id); nav('/app') }}>
            {o.logo ? <img src={o.logo} alt="" style={{ width: 34, height: 34, borderRadius: 8 }} /> : <span className="av" style={{ width: 34, height: 34, fontSize: 14, background: 'var(--teal)' }}>{o.name[0]}</span>}
            <span style={{ textAlign: 'start' }}><b>{o.name}</b><br /><span className="mute small">{o.role_name}{o.status !== 'ACTIVE' ? ' · ' + o.status : ''}</span></span>
            {o.demo && <span className="demo-badge" style={{ marginInlineStart: 'auto' }}>تجريبية</span>}
          </button>))}
      </div>
      <button className="btn ghost" style={{ marginTop: 14 }} onClick={() => s.logout()}>تسجيل الخروج</button>
    </div></div>
  )
}
