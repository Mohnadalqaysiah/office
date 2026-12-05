import { useApi } from '../../components/ui'

export default function AuditLog() {
  const a = useApi('/api/v1/audit-logs?limit=300')
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="top"><div><h1>سجل التدقيق</h1><div className="mute">سجل إلحاقي فقط لكل التغييرات الإدارية في شركتك (لا يمكن تعديله أو حذفه).</div></div></div>
      <div className="card scroll" style={{ padding: 0 }}><table>
        <thead><tr><th>الوقت</th><th>الإجراء</th><th>المنفّذ</th><th>الهدف</th><th>التفاصيل</th></tr></thead>
        <tbody>{a.data?.items.map((x: any) => <tr key={x.id}>
          <td className="num ltr small">{new Date(x.created_at).toLocaleString('en-GB')}</td><td className="ltr"><code>{x.action}</code></td>
          <td className="small">{x.actor_kind === 'PLATFORM' ? 'إدارة المنصة' : x.actor_kind === 'SYSTEM' ? 'النظام' : x.actor_kind === 'DEVICE' ? 'جهاز' : 'عضو'}</td>
          <td className="small ltr">{x.target_type || ''}</td><td className="small ltr" style={{ maxWidth: 380, overflowWrap: 'anywhere' }}>{JSON.stringify(x.data).slice(0, 220)}</td></tr>)}</tbody></table></div>
    </div>
  )
}
