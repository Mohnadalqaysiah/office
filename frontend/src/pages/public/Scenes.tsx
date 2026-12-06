// Motion graphics for the home page: SVG + CSS (no video files, crisp at any size, pauses until scrolled into view).
const N = '#1E2445', V = '#EFE6D8', R = '#FF3B3B', G = '#139C7A', P = '#6E56E8', O = '#E07B22', S = '#E6DCCB'

function Person({ x, y, c, s = 1 }: { x: number, y: number, c: string, s?: number }) {
  return <g transform={`translate(${x},${y}) scale(${s})`}>
    <ellipse cx="0" cy="22" rx="16" ry="5" fill="#000" opacity=".12" />
    <path d="M-13 20 Q-13 2 0 2 Q13 2 13 20 Z" fill={N} />
    <circle cx="0" cy="-7" r="8.5" fill="#C99B7A" />
    <circle className="state-cycle" cx="13" cy="-16" r="5" fill={c} stroke={V} strokeWidth="2" />
  </g>
}
function Desk({ x, y }: { x: number, y: number }) {
  return <g transform={`translate(${x},${y})`}>
    <path d="M-34 0 L0 -17 L34 0 L0 17 Z" fill="#fff" stroke="#DCCFBA" />
    <path d="M-34 0 v6 L0 23 v-6 Z" fill="#D9CCB6" /><path d="M34 0 v6 L0 23 v-6 Z" fill="#CFC0A7" />
    <rect x="-7" y="-20" width="14" height="11" rx="2" fill={N} /><rect x="-2" y="-9" width="4" height="4" fill={N} />
  </g>
}

/** Hero: an arch-shaped window into a living office. */
export function HeroScene() {
  return <div className="scene hero-art">
    <svg viewBox="0 0 560 572" role="img" aria-label="مكتب افتراضي حيّ: موظفون يعملون ويجتمعون ويتراسلون">
      <defs>
        <clipPath id="archclip"><path d="M40 572 V250 A240 240 0 0 1 520 250 V572 Z" /></clipPath>
        <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="#E2D6C3" strokeWidth="1" /></pattern>
      </defs>
      <path d="M40 572 V250 A240 240 0 0 1 520 250 V572 Z" fill={N} />
      <g clipPath="url(#archclip)">
        <rect x="40" y="10" width="480" height="562" fill="url(#grid)" opacity=".08" />
        <circle className="spin-slow" cx="280" cy="250" r="190" fill="none" stroke={V} strokeOpacity=".08" strokeWidth="1" strokeDasharray="2 10" />
        {/* floor */}
        <path d="M280 250 L500 360 L280 470 L60 360 Z" fill={V} />
        <path d="M60 360 v14 L280 484 v-14 Z" fill="#D6C8B2" /><path d="M500 360 v14 L280 484 v-14 Z" fill="#CBBBA2" />
        <g opacity=".55">{[0, 1, 2, 3, 4].map(i => <path key={i} d={`M${104 + i * 44} ${338 - i * 22} L${324 + i * 44} ${448 - i * 22}`} stroke="#E2D6C3" />)}</g>
        <Desk x={190} y={350} /><Desk x={250} y={380} /><Desk x={250} y={320} /><Desk x={310} y={350} />
        {/* meeting table */}
        <g transform="translate(395 330)"><ellipse cx="0" cy="0" rx="42" ry="21" fill="#fff" stroke="#DCCFBA" /><ellipse cx="0" cy="0" rx="30" ry="13" fill="#F4ECDF" /></g>
        <Person x={175} y={330} c={G} /><Person x={292} y={330} c={G} s={.95} />
        <g className="walk"><Person x={238} y={367} c={P} /></g>
        <Person x={398} y={300} c={P} s={.95} /><Person x={430} y={322} c={P} s={.95} />
        {/* plants */}
        <g transform="translate(120 372)"><rect x="-8" y="0" width="16" height="16" rx="3" fill={R} /><circle cx="0" cy="-8" r="12" fill={G} opacity=".9" /></g>
      </g>
      {/* floating cards */}
      <g className="float" style={{ animationDelay: '-1s' }}>
        <rect x="6" y="140" width="190" height="60" rx="18" fill="#fff" stroke="#E3D7C4" />
        <circle cx="168" cy="170" r="16" fill={G} /><path d="M160 170 l6 6 l11 -12" stroke="#fff" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <text x="146" y="166" textAnchor="end" fontSize="14" fontWeight="700" fill={N}>تم تسجيل الحضور</text>
        <text x="146" y="186" textAnchor="end" fontSize="12" fill="#676B84">09:02 · جهاز معتمد</text>
      </g>
      <g className="float" style={{ animationDelay: '-3s' }}>
        <rect x="360" y="70" width="190" height="56" rx="18" fill="#fff" stroke="#E3D7C4" />
        <g className="wave" transform="translate(378 86)">{[10, 18, 26, 14, 22, 9].map((h, i) => <rect key={i} x={i * 8} y={12 - h / 2} width="4" height={h} rx="2" fill={P} style={{ animationDelay: `${i * .12}s` }} />)}</g>
        <text x="534" y="94" textAnchor="end" fontSize="14" fontWeight="700" fill={N}>اجتماع الصباح</text>
        <text x="534" y="113" textAnchor="end" fontSize="12" fill="#676B84">4 مشاركين · صوتي</text>
      </g>
      <g className="float" style={{ animationDelay: '-4.5s' }}>
        <path d="M380 470 h150 a18 18 0 0 1 18 18 v20 a18 18 0 0 1 -18 18 h-136 l-14 12 v-12 a18 18 0 0 1 -18 -18 v-20 a18 18 0 0 1 18 -18 z" fill={R} />
        <text x="530" y="503" textAnchor="end" fontSize="14" fontWeight="600" fill="#fff">جاهزين للعرض؟ 👌</text>
      </g>
      <g transform="translate(470 210)"><path d="M0 -12 L12 0 L0 12 L-12 0 Z" fill={R} /><path className="ping" d="M0 -12 L12 0 L0 12 L-12 0 Z" fill="none" stroke={R} strokeWidth="2" /></g>
    </svg>
  </div>
}

/** Attendance: approved computer + verified network. */
export function AttendanceScene() {
  return <div className="scene" style={{ width: '82%' }}>
    <svg viewBox="0 0 400 380" role="img" aria-label="تسجيل حضور من كمبيوتر معتمد">
      <rect x="60" y="70" width="280" height="180" rx="16" fill={N} />
      <rect x="74" y="84" width="252" height="152" rx="8" fill={V} />
      <path d="M30 262 h340 l-22 26 h-296 z" fill="#2A3158" />
      <circle cx="200" cy="160" r="46" fill="#fff" />
      <path className="draw" style={{ ['--len' as any]: 90 }} d="M178 160 l15 15 l30 -32" stroke={G} strokeWidth="9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <g className="float"><rect x="230" y="20" width="150" height="44" rx="14" fill="#fff" stroke="#E3D7C4" />
        <text x="366" y="48" textAnchor="end" fontSize="14" fontWeight="700" fill={N}>🔐 جهاز معتمد</text></g>
      <g className="float" style={{ animationDelay: '-2.5s' }}><rect x="18" y="296" width="190" height="44" rx="14" fill="#fff" stroke="#E3D7C4" />
        <circle cx="190" cy="318" r="6" fill={G} /><text x="176" y="324" textAnchor="end" fontSize="13" fontWeight="600" fill={N}>الشبكة المعتادة · الأردن</text></g>
      <g transform="translate(330 320)"><path d="M0 -14 L14 0 L0 14 L-14 0 Z" fill={R} /><path className="ping" d="M0 -14 L14 0 L0 14 L-14 0 Z" fill="none" stroke={R} strokeWidth="2" /></g>
    </svg>
  </div>
}

/** Chat + voice call. */
export function ChatScene() {
  const bub = (x: number, y: number, w: number, t: string, mine: boolean, d: number) =>
    <g className="bubble-in" style={{ animationDelay: `${d}s` }}>
      <rect x={x} y={y} width={w} height="44" rx="18" fill={mine ? N : '#fff'} stroke={mine ? 'none' : '#E3D7C4'} />
      <text x={x + w - 16} y={y + 28} textAnchor="end" fontSize="14" fill={mine ? V : N}>{t}</text></g>
  return <div className="scene" style={{ width: '86%' }}>
    <svg viewBox="0 0 400 400" role="img" aria-label="محادثة فورية ومكالمة صوتية بين زميلين">
      {bub(140, 40, 240, 'صباح الخير، الملف جاهز؟', false, .2)}
      {bub(20, 96, 210, 'جاهز ✅ أرسلته للتو', true, .9)}
      {bub(150, 152, 230, 'ممتاز، نتصل دقيقتين؟', false, 1.6)}
      <g className="bubble-in" style={{ animationDelay: '2.3s' }}>
        <rect x="20" y="224" width="360" height="112" rx="26" fill={N} />
        <circle cx="330" cy="280" r="26" fill={V} /><text x="330" y="288" textAnchor="middle" fontSize="20" fontWeight="700" fill={N}>س</text>
        <text x="290" y="270" textAnchor="end" fontSize="16" fontWeight="700" fill="#fff">سارة أحمد</text>
        <text x="290" y="294" textAnchor="end" fontSize="13" fill="#A9ADC4">مكالمة صوتية · 02:14</text>
        <g className="wave" transform="translate(92 266)">{[14, 26, 34, 20, 30, 12, 24].map((h, i) => <rect key={i} x={i * 9} y={14 - h / 2} width="5" height={h} rx="2.5" fill={R} style={{ animationDelay: `${i * .11}s` }} />)}</g>
        <circle cx="58" cy="280" r="22" fill={R} /><path d="M49 280 h18" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      </g>
      <g className="bubble-in" style={{ animationDelay: '3s' }}><rect x="20" y="352" width="96" height="34" rx="17" fill="#fff" stroke="#E3D7C4" />
        <g transform="translate(42 369)" className="typing" fill={N}><circle cx="0" cy="0" r="3.5" /><circle cx="12" cy="0" r="3.5" opacity=".6" /><circle cx="24" cy="0" r="3.5" opacity=".35" /></g></g>
    </svg>
  </div>
}

/** Privacy: what is NOT collected. */
export function PrivacyScene() {
  const chip = (y: number, t: string, d: number) => <g className="bubble-in" style={{ animationDelay: `${d}s` }}>
    <rect x="150" y={y} width="230" height="42" rx="21" fill="rgba(255,255,255,.08)" stroke="rgba(255,255,255,.18)" />
    <path d={`M356 ${y + 13} l16 16 M372 ${y + 13} l-16 16`} stroke={R} strokeWidth="3.5" strokeLinecap="round" />
    <text x="342" y={y + 27} textAnchor="end" fontSize="14" fill={V}>{t}</text></g>
  return <div className="scene" style={{ width: '88%' }}>
    <svg viewBox="0 0 400 380" role="img" aria-label="ما لا تجمعه المنصة: لا كاميرا ولا لقطات شاشة ولا تسجيل لما تكتبه">
      <g transform="translate(70 190)">
        <path d="M0 -110 L80 -80 V0 C80 60 40 96 0 110 C-40 96 -80 60 -80 0 V-80 Z" fill={V} />
        <rect x="-26" y="-14" width="52" height="42" rx="8" fill={N} /><path d="M-16 -14 v-14 a16 16 0 0 1 32 0 v14" stroke={N} strokeWidth="8" fill="none" />
        <circle cx="0" cy="6" r="6" fill={R} />
      </g>
      {chip(70, 'بلا كاميرا أو ميكروفون', .2)}{chip(124, 'بلا لقطات للشاشة', .5)}{chip(178, 'بلا تسجيل لما تكتبه', .8)}{chip(232, 'بلا تتبّع موقع GPS', 1.1)}
      <g className="bubble-in" style={{ animationDelay: '1.5s' }}><rect x="150" y="294" width="230" height="42" rx="21" fill={G} />
        <text x="365" y="321" textAnchor="end" fontSize="14" fontWeight="600" fill="#fff">✓ كل ما يُرسل يراه الموظف</text></g>
    </svg>
  </div>
}

/** Reports: bars + day timeline. */
export function ReportsScene() {
  const hrs = [6.5, 7.8, 8.1, 7.2, 8.4]
  return <div className="scene" style={{ width: '84%' }}>
    <svg viewBox="0 0 400 360" role="img" aria-label="تقارير الحضور وساعات العمل">
      <rect x="10" y="20" width="380" height="320" rx="26" fill="#fff" stroke="#E3D7C4" />
      <text x="360" y="58" textAnchor="end" fontSize="16" fontWeight="700" fill={N}>ساعات العمل هذا الأسبوع</text>
      {hrs.map((h, i) => <g key={i}><rect className="bar-grow" style={{ animationDelay: `${.15 * i}s` }} x={300 - i * 62} y={250 - h * 20} width="40" height={h * 20} rx="10" fill={i === 2 ? R : N} />
        <text x={320 - i * 62} y="275" textAnchor="middle" fontSize="12" fill="#676B84">{['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس'][i]}</text></g>)}
      <g transform="translate(40 298)">
        <rect width="320" height="16" rx="8" fill="#F1E9DC" />
        <rect className="bar-grow" x="0" width="120" height="16" rx="8" fill={G} style={{ transformOrigin: 'left' }} />
        <rect x="120" width="30" height="16" fill={O} /><rect x="150" width="60" height="16" fill={P} /><rect x="210" width="80" height="16" fill={G} />
      </g>
    </svg>
  </div>
}
