import { useState } from 'react'
import { api, errText } from '../../api'
import { useApi } from '../../components/ui'

export default function Departments() {
  const d = useApi('/api/v1/departments')
  const [f, setF] = useState({ name: '', name_en: '', color: '#2ec4a6' }), [e, setE] = useState(''), [edit, setEdit] = useState<any>(null)
  const go = async (fn: () => Promise<any>) => { setE(''); try { await fn(); d.reload() } catch (x) { setE(errText(x)) } }
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="top"><div><h1>الأقسام</h1><div className="mute">الأقسام تحدد نطاق مدير القسم وتلوين المكاتب في المكتب الافتراضي.</div></div></div>
      <form className="card row" onSubmit={ev => { ev.preventDefault(); go(async () => { await api('/api/v1/departments', { body: { ...f, name_en: f.name_en || null } }); setF({ name: '', name_en: '', color: '#2ec4a6' }) }) }}>
        <input placeholder="اسم القسم" value={f.name} onChange={x => setF({ ...f, name: x.target.value })} required style={{ maxWidth: 220 }} />
        <input placeholder="Name (EN)" className="ltr" value={f.name_en} onChange={x => setF({ ...f, name_en: x.target.value })} style={{ maxWidth: 200 }} />
        <input type="color" value={f.color} onChange={x => setF({ ...f, color: x.target.value })} style={{ width: 56, padding: 4 }} aria-label="اللون" />
        <button className="btn p">إضافة قسم</button>
      </form>
      {e && <div className="err">{e}</div>}
      <div className="card" style={{ padding: 0 }}><table><thead><tr><th>القسم</th><th>English</th><th>الموظفون</th><th></th></tr></thead><tbody>
        {d.data?.items.map((x: any) => <tr key={x.id}>
          {edit?.id === x.id ? <>
            <td><input value={edit.name} onChange={v => setEdit({ ...edit, name: v.target.value })} /></td><td><input className="ltr" value={edit.name_en || ''} onChange={v => setEdit({ ...edit, name_en: v.target.value })} /></td>
            <td><input type="color" value={edit.color} onChange={v => setEdit({ ...edit, color: v.target.value })} style={{ width: 56, padding: 4 }} /></td>
            <td className="row"><button className="btn s p" onClick={() => go(async () => { await api(`/api/v1/departments/${x.id}`, { method: 'PATCH', body: { name: edit.name, name_en: edit.name_en || null, color: edit.color } }); setEdit(null) })}>حفظ</button><button className="btn s" onClick={() => setEdit(null)}>إلغاء</button></td></> : <>
            <td><span className="dot" style={{ background: x.color, marginInlineEnd: 8 }} />{x.name}</td><td className="ltr">{x.name_en}</td><td className="num">{x.employees}</td>
            <td className="row"><button className="btn s" onClick={() => setEdit({ ...x })}>تعديل</button>{x.employees === 0 && <button className="btn s d" onClick={() => go(() => api(`/api/v1/departments/${x.id}`, { method: 'DELETE' }))}>حذف</button>}</td></>}
        </tr>)}</tbody></table></div>
    </div>
  )
}
