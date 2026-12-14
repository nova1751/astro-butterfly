/** "3 天前" style relative time for comment timestamps. */
export function relTime(ts: number) {
  const diff = (Date.now() - ts) / 1000;
  const rtf = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });
  for (const [unit, s] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (diff >= s) return rtf.format(-Math.floor(diff / s), unit);
  }
  return '刚刚';
}
