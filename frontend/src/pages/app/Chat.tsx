import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, errText } from '../../api'
import { useComm, type Conv } from '../../comm/CommProvider'
import { Face } from '../../comm/CommUI'

const STATE: Record<string, [string, string]> = { WORKING: ['يعمل', 'var(--teal)'], IDLE: ['خامل', 'var(--yellow)'], ON_BREAK: ['استراحة', 'var(--amber)'],
  IN_MEETING: ['في اجتماع', 'var(--violet)'], CLOCKED_IN: ['حاضر', 'var(--teal)'], AWAY: ['بعيد', '#888'], OFFLINE: ['لم يسجّل حضوره', '#555'], CLOCKED_OUT: ['انصرف', '#555'] }
const time = (iso: string) => new Date(iso).toLocaleTimeString('ar-JO-u-nu-latn', { hour: '2-digit', minute: '2-digit' })
const day = (iso: string) => new Date(iso).toLocaleDateString('ar-JO-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' })

export default function Chat() {
  const c = useComm()
  const [params, setParams] = useSearchParams()
  const open = params.get('c')
  const [q, setQ] = useState(''), [newGroup, setNewGroup] = useState(false)
  const conv = c.convs.find(x => x.id === open) || null
  const startDirect = async (memberId: string) => { const r = await api('/api/v1/comm/conversations/direct', { body: { member_id: memberId } }); await c.reloadConvs(); setParams({ c: r.id }) }
  useEffect(() => { const to = params.get('to'); if (to) startDirect(to).catch(() => {}) }, [params.get('to')])
  useEffect(() => { c.setActive(open); return () => c.setActive(null) }, [open])
  useEffect(() => { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}) }, [])

  const people = c.members.filter(m => !m.me && m.can_chat && (!q || m.name.includes(q) || (m.department || '').includes(q)))
  const label = (x: Conv) => x.kind === 'TEAM' ? (x.department_id ? '# ' : '📣 ') + x.title : x.title
  const preview = (x: Conv) => x.last_message ? (x.last_message.deleted ? 'رسالة محذوفة' : x.last_message.body) : x.kind === 'TEAM' ? 'قناة الفريق' : 'ابدأ المحادثة'
  return (
    <div className={'chat' + (open ? ' has-open' : '')}>
      <aside className="chat-list card">
        <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>المحادثات</h2>
          <button className="btn s" onClick={() => setNewGroup(true)}>+ مجموعة</button></div>
        <input placeholder="ابحث عن زميل أو قسم" value={q} onChange={e => setQ(e.target.value)} />
        {q ? <div className="chat-items">{people.map(m => <button key={m.member_id} className="chat-item" onClick={() => { setQ(''); startDirect(m.member_id) }}>
          <Face name={m.name} /><div style={{ flex: 1 }}><b>{m.name}</b><div className="small mute">{[m.title, m.department].filter(Boolean).join(' · ')}</div></div>
          {m.state && <span className="dot" style={{ background: STATE[m.state]?.[1] }} />}</button>)}
          {!people.length && <div className="mute small">لا نتائج.</div>}</div>
          : <div className="chat-items">{c.convs.map(x => { const other = c.member(x.other_member_id)
            return <button key={x.id} className={'chat-item' + (x.id === open ? ' on' : '')} onClick={() => setParams({ c: x.id })}>
              {x.kind === 'DIRECT' ? <Face name={x.title} /> : <span className="face team">{x.kind === 'TEAM' ? (x.department_id ? '#' : '📣') : '👥'}</span>}
              <div style={{ flex: 1, minWidth: 0 }}><div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}><b className="ellipsis">{label(x)}</b>
                {x.last_message && <span className="small mute">{time(x.last_message.created_at)}</span>}</div>
                <div className="row" style={{ flexWrap: 'nowrap' }}><span className="small mute ellipsis" style={{ flex: 1 }}>{other?.state && <span className="dot" style={{ background: STATE[other.state]?.[1], marginInlineEnd: 6 }} />}{preview(x)}</span>
                  {x.unread > 0 && <span className="badge">{x.unread}</span>}</div></div></button> })}</div>}
      </aside>
      <section className="chat-thread card">
        {conv ? <Thread conv={conv} back={() => setParams({})} /> : <div className="mute" style={{ margin: 'auto', textAlign: 'center' }}>اختر محادثة، أو ابحث عن زميل لبدء محادثة جديدة.<br />قناة "الشركة كلها" وقناة قسمك متاحتان دائماً.</div>}
      </section>
      {newGroup && <NewGroup close={() => setNewGroup(false)} done={id => { setNewGroup(false); c.reloadConvs().then(() => setParams({ c: id })) }} />}
    </div>
  )
}

function Thread({ conv, back }: { conv: Conv, back: () => void }) {
  const c = useComm()
  const [items, setItems] = useState<any[]>([]), [more, setMore] = useState(false), [text, setText] = useState(''), [e, setE] = useState(''), [sending, setSending] = useState(false)
  const box = useRef<HTMLDivElement>(null), stick = useRef(true)
  const other = c.member(conv.other_member_id)
  useEffect(() => {
    setItems([]); stick.current = true
    api(`/api/v1/comm/conversations/${conv.id}/messages`).then(d => { setItems(d.items); setMore(d.has_more) })
    api(`/api/v1/comm/conversations/${conv.id}/read`, { method: 'POST' }).catch(() => {})
    return c.onMessage(m => {
      if (m.conversation_id !== conv.id) return
      if (m.type === 'chat.deleted') setItems(xs => xs.map(x => x.id === m.message_id ? { ...x, deleted: true, body: '' } : x))
      else { setItems(xs => xs.some(x => x.id === m.message.id) ? xs : [...xs, m.message]); if (!document.hidden) api(`/api/v1/comm/conversations/${conv.id}/read`, { method: 'POST' }).catch(() => {}) }
    })
  }, [conv.id])
  useLayoutEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight }, [items])
  const older = async () => { if (!items.length) return; const b = box.current!, h = b.scrollHeight
    const d = await api(`/api/v1/comm/conversations/${conv.id}/messages?before=${encodeURIComponent(items[0].created_at)}`); stick.current = false
    setItems(xs => [...d.items, ...xs]); setMore(d.has_more); requestAnimationFrame(() => { b.scrollTop = b.scrollHeight - h }) }
  const send = async () => {
    const body = text.trim(); if (!body || sending) return
    setSending(true); setE(''); stick.current = true
    try { const m = await api(`/api/v1/comm/conversations/${conv.id}/messages`, { body: { body } }); setItems(xs => xs.some(x => x.id === m.id) ? xs : [...xs, m]); setText('') }
    catch (x) { setE(errText(x)) } finally { setSending(false) }
  }
  let lastDay = ''
  return <>
    <header className="row" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 10, flexWrap: 'nowrap' }}>
      <button className="btn s ghost only-mobile" onClick={back} aria-label="رجوع">→</button>
      {conv.kind === 'DIRECT' ? <Face name={conv.title} /> : <span className="face team">{conv.kind === 'TEAM' ? '#' : '👥'}</span>}
      <div style={{ flex: 1, minWidth: 0 }}><b className="ellipsis">{conv.title}</b>
        <div className="small mute">{conv.kind === 'DIRECT' ? (other ? [STATE[other.state || '']?.[0], other.online ? 'متصل الآن' : null].filter(Boolean).join(' · ') : '') : conv.kind === 'TEAM' ? 'قناة فريق' : 'مجموعة'}</div></div>
      {conv.kind === 'DIRECT' && other && c.can('comm.call') && <button className="btn s p" disabled={!other.online || !other.can_call || c.call.phase !== 'idle'} title={!other.online ? 'غير متصل' : ''} onClick={() => c.startCall(other.member_id)}>📞 اتصال</button>}
    </header>
    <div className="msgs" ref={box} onScroll={e => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60 }}>
      {more && <button className="btn s ghost" style={{ alignSelf: 'center' }} onClick={older}>رسائل أقدم</button>}
      {items.map(m => {
        const d = day(m.created_at), sep = d !== lastDay; lastDay = d
        const mine = m.sender_id === c.me
        return <div key={m.id} style={{ display: 'contents' }}>
          {sep && <div className="day-sep">{d}</div>}
          {m.kind === 'TEXT' ? <div className={'msg' + (mine ? ' mine' : '')}>
            {!mine && conv.kind !== 'DIRECT' && <b className="small" style={{ color: 'var(--teal)' }}>{m.sender_name}</b>}
            <div className="bubble">{m.deleted ? <i className="mute">رسالة محذوفة</i> : m.body}</div>
            <span className="small mute">{time(m.created_at)}{mine && !m.deleted && <button className="link" onClick={() => api(`/api/v1/comm/messages/${m.id}`, { method: 'DELETE' })}> · حذف</button>}</span></div>
            : <div className="sys">{m.kind === 'CALL' ? '📞 ' : ''}{m.body} · {time(m.created_at)}</div>}
        </div>
      })}
      {!items.length && <div className="mute small" style={{ margin: 'auto' }}>لا رسائل بعد.</div>}
    </div>
    {e && <div className="err">{e}</div>}
    <div className="composer">
      <textarea rows={1} placeholder="اكتب رسالة…" value={text} maxLength={4000} onChange={x => setText(x.target.value)}
        onKeyDown={x => { if (x.key === 'Enter' && !x.shiftKey && !(x.nativeEvent as any).isComposing) { x.preventDefault(); send() } }} />
      <button className="btn p" disabled={!text.trim() || sending} onClick={send}>إرسال</button>
    </div>
  </>
}

function NewGroup({ close, done }: { close: () => void, done: (id: string) => void }) {
  const c = useComm()
  const [title, setTitle] = useState(''), [sel, setSel] = useState<string[]>([]), [e, setE] = useState('')
  return <div className="overlay"><div className="modal" style={{ display: 'grid', gap: 10, maxWidth: 460 }}>
    <h2>مجموعة جديدة</h2>
    <label className="f"><span>اسم المجموعة</span><input value={title} maxLength={120} onChange={x => setTitle(x.target.value)} /></label>
    <div style={{ maxHeight: 300, overflow: 'auto', display: 'grid', gap: 4 }}>{c.members.filter(m => !m.me && m.can_chat).map(m =>
      <label key={m.member_id} className="row" style={{ gap: 8 }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={sel.includes(m.member_id)}
        onChange={x => setSel(s => x.target.checked ? [...s, m.member_id] : s.filter(i => i !== m.member_id))} />{m.name} <span className="small mute">{m.department}</span></label>)}</div>
    {e && <div className="err">{e}</div>}
    <div className="row"><button className="btn p" disabled={!title.trim() || !sel.length} onClick={async () => { try { const r = await api('/api/v1/comm/conversations/group', { body: { title, member_ids: sel } }); done(r.id) } catch (x) { setE(errText(x)) } }}>إنشاء</button>
      <button className="btn" onClick={close}>إلغاء</button></div></div></div>
}
