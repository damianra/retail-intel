// Minimal 5-field cron matcher — `minute hour day-of-month month
// day-of-week`. Supports `*`, `*/n`, `a`, `a-b`, `a-b/n`, `a/n` and
// comma lists. Standard dom/dow OR semantics: when both fields are
// restricted, either matching is enough.

const RANGES = [
  [0, 59], // minute
  [0, 23], // hour
  [1, 31], // day of month
  [1, 12], // month
  [0, 7], // day of week (0 or 7 = Sunday — 7 normalized to 0)
];

function parseField(field, [min, max], name) {
  const values = new Set();
  for (const part of field.split(',')) {
    const segs = part.split('/');
    if (part === '' || segs.length > 2) {
      throw new Error(`invalid element in ${name} field: "${part}"`);
    }
    const [rangePart, stepStr] = segs;
    const step = stepStr == null ? 1 : Number(stepStr);
    if (!Number.isInteger(step) || step < 1) {
      throw new Error(`invalid step in ${name} field: ${part}`);
    }
    let lo;
    let hi;
    if (rangePart === '*') {
      [lo, hi] = [min, max];
    } else if (rangePart.includes('-')) {
      const m = rangePart.split('-');
      if (m.length !== 2 || m[0] === '' || m[1] === '') {
        throw new Error(`invalid range in ${name} field: ${part}`);
      }
      [lo, hi] = m.map(Number);
    } else {
      lo = Number(rangePart);
      // `a/n` means "starting at a, every n" → through max
      hi = stepStr == null ? lo : max;
    }
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max || lo > hi) {
      throw new Error(`invalid range in ${name} field: ${part}`);
    }
    for (let v = lo; v <= hi; v += step) values.add(v === 7 && max === 7 ? 0 : v);
  }
  return values;
}

export function parseCron(expr) {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`cron expects 5 fields, got ${parts.length}: "${expr}"`);
  }
  const names = ['minute', 'hour', 'day-of-month', 'month', 'day-of-week'];
  return parts.map((p, i) => parseField(p, RANGES[i], names[i]));
}

export function cronMatches(expr, date = new Date()) {
  const [minute, hour, dom, month, dow] = parseCron(expr);
  if (!minute.has(date.getMinutes())) return false;
  if (!hour.has(date.getHours())) return false;
  if (!month.has(date.getMonth() + 1)) return false;
  const domRestricted = expr.trim().split(/\s+/)[2] !== '*';
  const dowRestricted = expr.trim().split(/\s+/)[4] !== '*';
  const domOk = dom.has(date.getDate());
  const dowOk = dow.has(date.getDay());
  if (domRestricted && dowRestricted) return domOk || dowOk;
  return domOk && dowOk;
}

// Next matching minute strictly after `from` (used for logs/status,
// the tick loop uses cronMatches directly).
export function nextCron(expr, from = new Date()) {
  const t = new Date(Math.floor(from.getTime() / 60000) * 60000 + 60000);
  // 5-year window covers the longest gap of a valid expr (Feb 29).
  const limit = t.getTime() + 5 * 366 * 86400000;
  while (t.getTime() < limit) {
    if (cronMatches(expr, t)) return new Date(t);
    t.setMinutes(t.getMinutes() + 1);
  }
  throw new Error(`no cron match within a year: "${expr}"`);
}
