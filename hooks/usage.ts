import type { TokenTotals, UsageReport } from '../types'

/**
 * Counts the tokens Claude Code recorded for a project: every assistant message's
 * usage in the project's transcripts (~/.claude/projects/<cwd with non-alphanumerics
 * as dashes>/**.jsonl, subagents and workflow agents included), once per message id.
 * Each file's totals are cached by size and mtime under ~/Library/Caches/eta-schedule,
 * so only files that changed are read again.
 *
 * argv: <cwd> <sessionId>. Prints one JSON object (UsageReport without checkedAt).
 */
export const USAGE_PY = String.raw`
import json, os, re, sys, tempfile

cwd, sid = sys.argv[1], sys.argv[2]
proj = os.path.join(os.path.expanduser('~/.claude/projects'), re.sub('[^A-Za-z0-9]', '-', cwd))
if not os.path.isfile(os.path.join(proj, sid + '.jsonl')):
    import glob
    hits = sorted(glob.glob(os.path.join(os.path.expanduser('~/.claude/projects'), '*', sid + '.jsonl')))
    if hits:
        proj = os.path.dirname(hits[0])
cache_dir = os.path.expanduser('~/Library/Caches/eta-schedule')
cache_path = os.path.join(cache_dir, os.path.basename(proj) + '.json')
FIELDS = ('input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens')

try:
    with open(cache_path) as f:
        cache = json.load(f)
    if cache.get('v') != 3:
        raise ValueError
except Exception:
    cache = {'v': 3, 'files': {}}
files = cache['files']

def scan(path):
    best = {}
    first = last = None
    with open(path, 'rb') as f:
        for raw in f:
            has_usage = b'"usage"' in raw
            if not has_usage and first is not None:
                continue
            try:
                e = json.loads(raw)
            except Exception:
                continue
            ts = e.get('timestamp') if isinstance(e, dict) else None
            if isinstance(ts, str):
                if first is None or ts < first:
                    first = ts
                if last is None or ts > last:
                    last = ts
            if not has_usage:
                continue
            m = e.get('message')
            if not isinstance(m, dict) or m.get('role') != 'assistant':
                continue
            u = m.get('usage')
            if not isinstance(u, dict):
                continue
            key = m.get('id') or e.get('requestId') or e.get('uuid')
            row = best.setdefault(key, [0, 0, 0, 0])
            for i, k in enumerate(FIELDS):
                v = u.get(k)
                if isinstance(v, int) and v > row[i]:
                    row[i] = v
    return {'ids': {str(k): row for k, row in best.items()}, 'first': first, 'last': last}

alive = set()
if os.path.isdir(proj):
    for root, dirs, names in os.walk(proj):
        for name in names:
            if not name.endswith('.jsonl'):
                continue
            p = os.path.join(root, name)
            try:
                st = os.stat(p)
            except OSError:
                continue
            alive.add(p)
            sig = [st.st_size, st.st_mtime_ns]
            old = files.get(p)
            if old and old.get('sig') == sig:
                continue
            try:
                files[p] = dict(scan(p), sig=sig)
            except OSError:
                pass
for p in list(files):
    if p not in alive:
        del files[p]

def total(paths):
    # A message copied into another transcript (a fork, a resume) counts once.
    merged = {}
    first = None
    for p in paths:
        r = files[p]
        for k, row in r['ids'].items():
            have = merged.get(k)
            merged[k] = row if have is None else [max(a, b) for a, b in zip(have, row)]
        if r['first'] and (first is None or r['first'] < first):
            first = r['first']
    t = [0, 0, 0, 0]
    for row in merged.values():
        for i in range(4):
            t[i] += row[i]
    return {'input': t[0], 'output': t[1], 'cacheWrite': t[2], 'cacheRead': t[3],
            'total': sum(t), 'messages': len(merged), 'firstAt': first}

own_file = os.path.join(proj, sid + '.jsonl')
own_dir = os.path.join(proj, sid) + os.sep
session = [p for p in files if p == own_file or p.startswith(own_dir)]
sessions = len([p for p in files if os.path.dirname(p) == proj])

os.makedirs(cache_dir, exist_ok=True)
fd, tmp = tempfile.mkstemp(dir=cache_dir)
with os.fdopen(fd, 'w') as f:
    json.dump(cache, f)
os.replace(tmp, cache_path)

print(json.dumps({'project': total(list(files)), 'session': total(session), 'sessions': sessions, 'files': len(files)}))
`

const isTotals = (v: unknown): v is TokenTotals => {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return ['input', 'output', 'cacheWrite', 'cacheRead', 'total', 'messages'].every(k => typeof r[k] === 'number')
}

/** Reads the counter's output; undefined when it is not what the counter prints. */
export function parseUsage(stdout: string, checkedAt: number): UsageReport | undefined {
  try {
    const r = JSON.parse(stdout) as Record<string, unknown>
    if (!isTotals(r.project) || !isTotals(r.session) || typeof r.sessions !== 'number') return undefined
    return { project: r.project, session: r.session, sessions: r.sessions, checkedAt }
  } catch {
    return undefined
  }
}

/** 1234 -> "1.2k", 1234567 -> "1.2M", 1234567890 -> "1.23B". */
export function compact(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`
  return `${n}`
}

/** "312k out · 1.1M in · 2.0M cache write · 39.8M cache read" */
export function breakdown(t: TokenTotals): string {
  return `${compact(t.output)} out · ${compact(t.input)} in · ${compact(t.cacheWrite)} cache write · ${compact(t.cacheRead)} cache read`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Oct 20" in the schedule's time zone, from an ISO timestamp. */
export function day(iso: string, utcOffsetMinutes: number): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso.slice(0, 10)
  const d = new Date(ms + utcOffsetMinutes * 60_000)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
}
