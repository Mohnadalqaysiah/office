import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../api'
import { useLive, liveSend } from '../live'
import { useSession } from '../session'
import { closePeer, getMic, makePeer, meter, onSignal, playTone, sendOffer, stopTone, type Peer } from './rtc'

export type Member = { member_id: string, name: string, employee_id: string | null, title: string | null, department: string | null,
  state: string | null, online: boolean, can_chat: boolean, can_call: boolean, busy: boolean, me: boolean }
export type Conv = { id: string, kind: 'DIRECT' | 'GROUP' | 'TEAM', title: string, other_member_id: string | null, department_id: string | null,
  unread: number, last_message: any, last_message_at: string }
type CallState = { phase: 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active', id?: string, peer?: { id: string, name: string }, started?: number, muted?: boolean, error?: string }
type RoomPeer = { id: string, name: string, muted: boolean, level: number }
type MeetingState = { roomId: string | null, name?: string, peers: RoomPeer[], muted: boolean, myLevel: number, error?: string }

type Comm = {
  me: string | null, members: Member[], member: (id: string | null | undefined) => Member | undefined, reloadMembers: () => void,
  convs: Conv[], reloadConvs: () => Promise<void>, unread: number, setActive: (id: string | null) => void,
  onMessage: (f: (m: any) => void) => () => void,
  call: CallState, startCall: (memberId: string) => void, accept: () => void, reject: () => void, hangup: () => void, toggleCallMute: () => void,
  rooms: Record<string, { member_id: string, name: string, muted: boolean }[]>, meeting: MeetingState,
  join: (roomId: string, name: string) => void, leave: () => void, toggleMute: () => void,
  can: (p: string) => boolean, live: string,
}
const Ctx = createContext<Comm | null>(null)
export const useComm = () => useContext(Ctx)!

const ERR: Record<string, string> = { OFFLINE: 'الزميل غير متصل الآن', BUSY: 'الزميل في مكالمة أو اجتماع', FORBIDDEN: 'ليست لديك صلاحية', NOT_FOUND: 'الغرفة غير متاحة',
  ROOM_FULL: 'الغرفة ممتلئة', IN_CALL: 'أنهِ المكالمة الحالية أولاً', MIC: 'لم يُسمح باستخدام الميكروفون. فعّله من إعدادات المتصفح', no_answer: 'لم يتم الرد', rejected: 'رفض المكالمة', disconnected: 'انقطع الاتصال' }
export const commErr = (c?: string) => (c && ERR[c]) || c || ''

export function CommProvider({ children }: { children: ReactNode }) {
  const s = useSession()
  const enabled = !!s.ctx && (s.can('comm.chat') || s.can('comm.call') || s.can('comm.meeting.join'))
  const [members, setMembers] = useState<Member[]>([]), [me, setMe] = useState<string | null>(null)
  const [convs, setConvs] = useState<Conv[]>([])
  const active = useRef<string | null>(null)
  const subs = useRef(new Set<(m: any) => void>())
  const [call, setCall] = useState<CallState>({ phase: 'idle' })
  const callRef = useRef(call); callRef.current = call
  const local = useRef<MediaStream | null>(null)
  const peers = useRef(new Map<string, Peer>())
  const ice = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }])
  const [rooms, setRooms] = useState<Comm['rooms']>({})
  const [meeting, setMeeting] = useState<MeetingState>({ roomId: null, peers: [], muted: false, myLevel: 0 })
  const meetRef = useRef(meeting); meetRef.current = meeting

  const reloadMembers = useCallback(() => { if (s.can('comm.chat')) api('/api/v1/comm/directory').then(d => { setMembers(d.items); setMe(d.me) }).catch(() => {}) }, [s.ctx?.organization.id])
  const reloadConvs = useCallback(async () => { if (s.can('comm.chat')) { try { setConvs((await api('/api/v1/comm/conversations')).items) } catch { /* */ } } }, [s.ctx?.organization.id])
  useEffect(() => { if (!enabled) return; reloadMembers(); reloadConvs(); const t = setInterval(reloadMembers, 60000); return () => clearInterval(t) }, [enabled, reloadMembers, reloadConvs])
  useEffect(() => { if (s.can('comm.meeting.join')) api('/api/v1/comm/rooms').then(r => { ice.current = r.ice; const snap: any = {}; r.items.forEach((x: any) => snap[x.id] = x.participants); setRooms(snap) }).catch(() => {}) }, [s.ctx?.organization.id])

  // ---------------------------------------------------------------- media
  const mic = async () => { if (!local.current) local.current = await getMic(); return local.current }
  const releaseMic = () => { local.current?.getTracks().forEach(t => t.stop()); local.current = null }
  const dropPeers = () => { peers.current.forEach(closePeer); peers.current.clear() }
  const endCall = (reason?: string) => { stopTone(); dropPeers(); if (!meetRef.current.roomId) releaseMic(); if (reason) playTone('end'); setCall({ phase: 'idle', error: reason && reason !== 'ended' ? commErr(reason) : undefined }) }

  // levels for the meeting UI (speaking indicators)
  useEffect(() => {
    if (!meeting.roomId) return
    const lm = local.current ? meter(local.current) : null
    const t = setInterval(() => setMeeting(m => ({ ...m, myLevel: m.muted ? 0 : lm?.level() || 0, peers: m.peers.map(p => ({ ...p, level: peers.current.get(p.id)?.level || 0 })) })), 200)
    return () => { clearInterval(t); lm?.stop() }
  }, [meeting.roomId])

  // ---------------------------------------------------------------- live messages
  const live = useLive(async m => {
    switch (m.type) {
      case 'chat.message': {
        const mine = m.message.sender_id === me
        setConvs(cs => {
          const i = cs.findIndex(c => c.id === m.conversation_id)
          if (i < 0) { reloadConvs(); return cs }
          const c = { ...cs[i], last_message: m.message, last_message_at: m.message.created_at, unread: cs[i].unread + (!mine && (active.current !== m.conversation_id || document.hidden) ? 1 : 0) }
          return [c, ...cs.filter((_, j) => j !== i)]
        })
        if (!mine && (active.current !== m.conversation_id || document.hidden)) {
          playTone('message')
          if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(m.message.sender_name || 'رسالة جديدة', { body: m.message.body.slice(0, 120), tag: m.conversation_id })
        }
        break
      }
      case 'chat.conversation': reloadConvs(); break
      case 'member.online': setMembers(ms => ms.map(x => x.member_id === m.member_id ? { ...x, online: m.online } : x)); break
      case 'presence.changed': setMembers(ms => ms.map(x => x.employee_id === m.employee_id ? { ...x, state: m.state } : x)); break
      // ---- calls
      case 'call.incoming':
        if (callRef.current.phase !== 'idle' || meetRef.current.roomId) { liveSend({ type: 'call.reject', call_id: m.call_id }); break }
        setCall({ phase: 'incoming', id: m.call_id, peer: { id: m.from, name: m.from_name } }); playTone('ring')
        if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification('مكالمة واردة', { body: m.from_name, tag: 'call' })
        break
      case 'call.ringing': playTone('ringback'); break
      case 'call.failed': endCall(); setCall({ phase: 'idle', error: commErr(m.reason) }); break
      case 'call.taken': if (callRef.current.id === m.call_id) { stopTone(); setCall({ phase: 'idle' }) } break
      case 'call.accepted': {   // I called: I make the offer
        stopTone(); if (m.ice) ice.current = m.ice
        const c = callRef.current; if (!c.peer || c.id !== m.call_id) break
        const p = makePeer(c.peer.id, await mic(), ice.current, { call_id: m.call_id }, st => { if (st === 'connected') setCall(x => ({ ...x, phase: 'active', started: x.started || Date.now() })) })
        peers.current.set(c.peer.id, p); setCall(x => ({ ...x, phase: 'connecting' }))
        await sendOffer(p, { call_id: m.call_id })
        break
      }
      case 'call.connected': {   // I answered: wait for the offer
        if (m.ice) ice.current = m.ice
        const c = callRef.current; if (!c.peer) break
        const p = makePeer(c.peer.id, await mic(), ice.current, { call_id: m.call_id }, st => { if (st === 'connected') setCall(x => ({ ...x, phase: 'active', started: x.started || Date.now() })) })
        peers.current.set(c.peer.id, p)
        break
      }
      case 'call.ended': if (callRef.current.id === m.call_id) endCall(m.reason); break
      case 'rtc.signal': {
        const p = peers.current.get(m.from)
        if (!p && m.room_id && meetRef.current.roomId === m.room_id && m.data.sdp?.type === 'offer') {   // someone joined after me
          const np = makePeer(m.from, await mic(), ice.current, { room_id: m.room_id }); peers.current.set(m.from, np)
          await onSignal(np, m.data, { room_id: m.room_id })
        } else if (p) await onSignal(p, m.data, m.call_id ? { call_id: m.call_id } : { room_id: m.room_id })
        break
      }
      // ---- meetings
      case 'meeting.rooms': setRooms(m.rooms); break
      case 'meeting.joined': {
        if (m.ice) ice.current = m.ice
        setMeeting(x => ({ ...x, roomId: m.room_id, peers: m.peers.map((p: any) => ({ id: p.member_id, name: p.name, muted: p.muted, level: 0 })), error: undefined }))
        const stream = await mic()
        for (const p of m.peers) {   // newcomer calls everyone already in the room
          const np = makePeer(p.member_id, stream, ice.current, { room_id: m.room_id }); peers.current.set(p.member_id, np)
          await sendOffer(np, { room_id: m.room_id })
        }
        break
      }
      case 'meeting.peer_joined': setMeeting(x => x.roomId === m.room_id ? { ...x, peers: [...x.peers.filter(p => p.id !== m.member_id), { id: m.member_id, name: m.name, muted: m.muted, level: 0 }] } : x); break
      case 'meeting.peer_left': { const p = peers.current.get(m.member_id); if (p) { closePeer(p); peers.current.delete(m.member_id) } setMeeting(x => ({ ...x, peers: x.peers.filter(p => p.id !== m.member_id) })); break }
      case 'meeting.peer_muted': setMeeting(x => ({ ...x, peers: x.peers.map(p => p.id === m.member_id ? { ...p, muted: m.muted } : p) })); break
      case 'meeting.failed': releaseMicIfIdle(); setMeeting(x => ({ ...x, roomId: null, error: commErr(m.reason) })); break
      case 'meeting.left': dropPeers(); releaseMicIfIdle(); setMeeting({ roomId: null, peers: [], muted: false, myLevel: 0, error: 'انضممت للغرفة من جهاز آخر' }); break
    }
  }, enabled)
  const releaseMicIfIdle = () => { if (callRef.current.phase === 'idle') releaseMic() }

  // the socket dropped: the server ends calls / room seats on disconnect
  useEffect(() => { if (live === 'down') { if (callRef.current.phase !== 'idle') endCall('disconnected'); if (meetRef.current.roomId) { dropPeers(); releaseMic(); setMeeting({ roomId: null, peers: [], muted: false, myLevel: 0 }) } } }, [live])

  // ---------------------------------------------------------------- actions
  const startCall = async (memberId: string) => {
    if (callRef.current.phase !== 'idle') return
    if (meetRef.current.roomId) { setCall({ phase: 'idle', error: 'غادر الاجتماع أولاً' }); return }
    const who = members.find(x => x.member_id === memberId)
    try { await mic() } catch { setCall({ phase: 'idle', error: commErr('MIC') }); return }
    const id = crypto.randomUUID()
    setCall({ phase: 'outgoing', id, peer: { id: memberId, name: who?.name || '' } })
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {})
    if (!liveSend({ type: 'call.invite', to: memberId, call_id: id })) endCall('disconnected')
  }
  const accept = async () => {
    const c = callRef.current; if (c.phase !== 'incoming') return
    stopTone()
    try { await mic() } catch { liveSend({ type: 'call.reject', call_id: c.id }); setCall({ phase: 'idle', error: commErr('MIC') }); return }
    setCall({ ...c, phase: 'connecting' }); liveSend({ type: 'call.accept', call_id: c.id })
  }
  const reject = () => { const c = callRef.current; liveSend({ type: 'call.reject', call_id: c.id }); endCall() }
  const hangup = () => { const c = callRef.current; liveSend({ type: c.phase === 'outgoing' ? 'call.cancel' : 'call.end', call_id: c.id }); endCall() }
  const toggleCallMute = () => { const m = !callRef.current.muted; local.current?.getAudioTracks().forEach(t => t.enabled = !m); setCall(x => ({ ...x, muted: m })) }

  const join = async (roomId: string, name: string) => {
    if (callRef.current.phase !== 'idle') { setMeeting(x => ({ ...x, error: commErr('IN_CALL') })); return }
    if (meetRef.current.roomId) leave()
    try { await mic() } catch { setMeeting(x => ({ ...x, error: commErr('MIC') })); return }
    local.current?.getAudioTracks().forEach(t => t.enabled = true)
    setMeeting({ roomId: null, name, peers: [], muted: false, myLevel: 0 })
    liveSend({ type: 'meeting.join', room_id: roomId })
  }
  const leave = () => { const r = meetRef.current.roomId; if (r) liveSend({ type: 'meeting.leave', room_id: r }); dropPeers(); releaseMicIfIdle(); setMeeting({ roomId: null, peers: [], muted: false, myLevel: 0 }) }
  const toggleMute = () => { const m = !meetRef.current.muted; local.current?.getAudioTracks().forEach(t => t.enabled = !m); setMeeting(x => ({ ...x, muted: m })); liveSend({ type: 'meeting.mute', room_id: meetRef.current.roomId, muted: m }) }

  const value: Comm = {
    me, members, member: id => members.find(x => x.member_id === id), reloadMembers, convs, reloadConvs,
    unread: convs.reduce((a, c) => a + c.unread, 0),
    setActive: id => { active.current = id; if (id) setConvs(cs => cs.map(c => c.id === id ? { ...c, unread: 0 } : c)) },
    onMessage: f => { subs.current.add(f); return () => { subs.current.delete(f) } },
    call, startCall, accept, reject, hangup, toggleCallMute, rooms, meeting, join, leave, toggleMute,
    can: p => s.can(p), live,
  }
  // chat page listens to messages of the open conversation
  useLive(m => { if (m.type === 'chat.message' || m.type === 'chat.deleted') subs.current.forEach(f => f(m)) }, enabled)
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
