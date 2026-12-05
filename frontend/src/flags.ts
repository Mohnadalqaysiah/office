export const FLAG_AR: Record<string, string> = {
  new_network: 'شبكة غير معتادة', network_changed: 'تغيّرت الشبكة أثناء الدوام', foreign_country: 'من خارج الدولة', offline_clock_in: 'سُجّل دون إنترنت',
}
export const flagText = (f: string[] | undefined) => (f || []).map(x => FLAG_AR[x] || x).join('، ')
export const netText = (x: any) => [x.network_name || (x.network?.startsWith('NET:') ? 'شبكة ' + x.network.slice(4) : x.network), x.country].filter(Boolean).join(' · ')
