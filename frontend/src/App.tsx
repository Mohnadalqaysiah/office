import { lazy, Suspense, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useSession } from './session'
import Landing from './pages/Landing'
import { About, Brand, Contact, Privacy, Terms } from './pages/public/Pages'
import Login from './pages/Login'
import Register from './pages/Register'
import AcceptInvite from './pages/AcceptInvite'
import OrgPicker from './pages/OrgPicker'
import Shell from './pages/app/Shell'
import Overview from './pages/app/Overview'
import Employees from './pages/app/Employees'
import Departments from './pages/app/Departments'
import Attendance from './pages/app/Attendance'
import Policies from './pages/app/Policies'
import Subscription from './pages/app/Subscription'
import Settings from './pages/app/Settings'
import AuditLog from './pages/app/AuditLog'
import MyWork from './pages/app/MyWork'
import Devices from './pages/app/Devices'
import Security from './pages/app/Security'
import Onboarding from './pages/app/Onboarding'
import PlatformApp from './pages/platform/PlatformApp'
import Chat from './pages/app/Chat'
import Meetings from './pages/app/Meetings'
import { CommProvider } from './comm/CommProvider'
import { CommOverlay } from './comm/CommUI'

const Office = lazy(() => import('./pages/app/Office'))
const Studio = lazy(() => import('./pages/app/Studio'))

function Protected({ children }: { children: ReactNode }) {
  const s = useSession(), loc = useLocation()
  if (!s.ready) return <div className="pub"><div className="mute">جارٍ التحميل…</div></div>
  if (!s.user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />
  if (!s.ctx) return <OrgPicker />
  return <>{children}</>
}

const Wait = () => <div className="pub"><div className="mute">جارٍ تحميل المحرك ثلاثي الأبعاد…</div></div>

export default function App() {
  const s = useSession()
  return (
    <CommProvider key={s.ctx?.organization.id || 'none'}>
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/about" element={<About />} />
      <Route path="/brand" element={<Brand />} />
      <Route path="/contact" element={<Contact />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/terms" element={<Terms />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/invite/accept" element={<AcceptInvite />} />
      <Route path="/platform/*" element={<PlatformApp />} />
      <Route path="/office" element={<Protected><Suspense fallback={<Wait />}><Office /></Suspense></Protected>} />
      <Route path="/app" element={<Protected><Shell /></Protected>}>
        <Route index element={<Overview />} />
        <Route path="me" element={<MyWork />} />
        <Route path="avatar" element={<Suspense fallback={<Wait />}><Studio /></Suspense>} />
        <Route path="devices" element={<Devices />} />
        <Route path="chat" element={<Chat />} />
        <Route path="meetings" element={<Meetings />} />
        <Route path="security" element={<Security />} />
        <Route path="employees" element={<Employees />} />
        <Route path="departments" element={<Departments />} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="policies" element={<Policies />} />
        <Route path="subscription" element={<Subscription />} />
        <Route path="settings" element={<Settings />} />
        <Route path="audit" element={<AuditLog />} />
        <Route path="onboarding" element={<Onboarding />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    {s.ctx && <CommOverlay />}
    </CommProvider>
  )
}
