// Where Claude and each helper went: the web pages they opened, the ones that would not load, what
// came up in their searches, and the files they read. Read from the session's transcripts (the
// lead's and every helper's), so it covers helpers that started before this pane was loaded.
import type { PartTrack, SchedulePart, SourceItem, SourceKind, SourceOwner, TrackedAgent } from '../types'
import { followed } from './track'

/** The lead's own key among the owners; every other key is a helper's id. */
export const MAIN = 'main'
/** The state key that says every helper is listed at the pane's foot, not only the newest. */
export const ALL_KEY = 'foot-all'
/** Helpers listed at the pane's foot until "show all" is pressed. */
export const MAX_FOOT = 8

/** The groups of a source list, in the order they are drawn. */
export const GROUPS: ReadonlyArray<{ kind: SourceKind; title: string }> = [
  { kind: 'open', title: 'Pages opened' },
  { kind: 'fail', title: 'Tried, did not load' },
  { kind: 'file', title: 'Files read' },
  { kind: 'found', title: 'Came up in a search, not opened' },
]

const KINDS: readonly string[] = GROUPS.map(g => g.kind)

/** "www.example.com" from a web address; the address itself when it is not one. */
export function siteOf(url: string): string {
  const m = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(url)
  return m ? m[1]!.toLowerCase().replace(/^www\./, '') : url
}

/** A source's name: its title, else the last piece of its address; a file's own name. */
export function nameOfSource(item: SourceItem): string {
  if (item.title !== undefined && item.title.trim() !== '') return item.title.trim()
  const bare = item.kind === 'file' ? item.at : item.at.replace(/^https?:\/\/[^/?#]+/i, '').replace(/[?#].*$/, '')
  const last = bare.split('/').filter(x => x !== '').pop()
  if (last === undefined) return siteOf(item.at)
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/** Where a source is, in short: the site, or the file's folder with the home folder as ~. */
export function placeOf(item: SourceItem): string {
  if (item.kind !== 'file') return siteOf(item.at)
  return item.at.replace(/^\/Users\/[^/]+/, '~').replace(/\/[^/]*$/, '')
}

/** How many sources an owner has in all (the list itself may be cut to its newest). */
export const countOf = (owner: SourceOwner | undefined): number => (owner ? GROUPS.reduce((n, g) => n + (owner.counts[g.kind] ?? 0), 0) : 0)

/** An owner's groups that hold anything, with how many each has and how many are not listed. */
export function groupsOf(owner: SourceOwner): Array<{ kind: SourceKind; title: string; n: number; items: SourceItem[]; more: number }> {
  return GROUPS.flatMap(g => {
    const items = owner.items.filter(i => i.kind === g.kind)
    const n = owner.counts[g.kind] ?? items.length
    return n > 0 ? [{ ...g, n, items, more: Math.max(0, n - items.length) }] : []
  })
}

/** An owner's whole list as plain text, for the copy button. */
export function copyText(name: string, owner: SourceOwner): string {
  const lines = [`Sources: ${name}`]
  for (const g of groupsOf(owner)) {
    lines.push('', `${g.title} (${g.n})`)
    for (const i of g.items) lines.push(i.kind === 'file' ? i.at : `${nameOfSource(i)} - ${i.at}`)
    if (g.more > 0) lines.push(`and ${g.more} earlier`)
  }
  return lines.join('\n') + '\n'
}

/** Whose sources a part's row shows: the lead's for its own row, else the helpers it follows that have any. */
export function ownersOf(part: Pick<SchedulePart, 'id'> & { track?: PartTrack }, agents: readonly TrackedAgent[], all: Readonly<Record<string, SourceOwner>>): string[] {
  if (part.id === 'lead') return countOf(all[MAIN]) > 0 ? [MAIN] : []
  if (!part.track) return []
  return followed(part.track, agents).map(a => a.id).filter(id => countOf(all[id]) > 0)
}

/** Everyone with sources, for the pane's foot: the lead first, then the helpers, the newest first. */
export function everyone(all: Readonly<Record<string, SourceOwner>>): string[] {
  const helpers = Object.keys(all).filter(id => id !== MAIN && countOf(all[id]) > 0).sort((a, b) => all[b]!.last - all[a]!.last)
  return countOf(all[MAIN]) > 0 ? [MAIN, ...helpers] : helpers
}

/** A web address a link may carry; undefined for anything else, which is drawn as plain text. */
export const linkTo = (item: SourceItem): string | undefined => (item.kind !== 'file' && /^https?:\/\//i.test(item.at) && item.at.length <= 2000 ? item.at : undefined)

/**
 * Reads the session's transcripts: each web page fetched or opened in a browser (with whether it
 * loaded), each search's results, each file read. Only the bytes added since the last look are
 * read; what was found so far is kept under ~/Library/Caches/eta-schedule.
 *
 * argv: <cwd> <sessionId>. Prints {"<owner>": {label, last, counts, items}} with 'main' for the lead.
 */
export const SOURCES_PY = String.raw`
import datetime, glob, json, os, re, sys, tempfile, time

cwd, sid = sys.argv[1], sys.argv[2]
PER_KIND, MAX_OWNERS = 25, 120
root = os.path.expanduser('~/.claude/projects')
proj = os.path.join(root, re.sub('[^A-Za-z0-9]', '-', cwd))
if not os.path.isfile(os.path.join(proj, sid + '.jsonl')):
    hits = sorted(glob.glob(os.path.join(root, '*', sid + '.jsonl')))
    if hits:
        proj = os.path.dirname(hits[0])
cache_dir = os.path.expanduser('~/Library/Caches/eta-schedule')
cache_path = os.path.join(cache_dir, 'sources-' + re.sub('[^A-Za-z0-9-]', '', sid) + '.json')
try:
    with open(cache_path) as f:
        cache = json.load(f)
    if cache.get('v') != 1:
        raise ValueError
except Exception:
    cache = {'v': 1, 'files': {}}

NAV = re.compile(r'^mcp__(Claude_Browser|claude-in-chrome|remote-devices__Claude_Browser)__(navigate|preview_start|browser_batch)$')
MARKS = (b'"WebFetch"', b'"WebSearch"', b'"Read"', b'__navigate"', b'__preview_start"', b'__browser_batch"')
LOCAL = re.compile(r'^https?://(localhost|127\.|0\.0\.0\.0|\[::1\]|[^/]*\.localhost)', re.I)

def web(url):
    if not isinstance(url, str) or url.strip() in ('', 'back', 'forward'):
        return None
    url = url.strip()
    if not re.match(r'^[a-z][a-z0-9+.-]*:', url, re.I):
        url = 'https://' + url
    return url if re.match(r'^https?://', url, re.I) and not LOCAL.match(url) else None

def wanted(name, given):
    if not isinstance(given, dict):
        return None
    if name == 'WebSearch':
        return ['search']
    if name == 'Read':
        return ['file', given['file_path']] if isinstance(given.get('file_path'), str) else None
    if name == 'WebFetch':
        url = web(given.get('url'))
        return ['page', url] if url else None
    m = NAV.match(name)
    if not m:
        return None
    if m.group(2) != 'browser_batch':
        url = web(given.get('url'))
        return ['nav', url] if url else None
    urls = [web(a['input'].get('url')) for a in given.get('actions') or [] if isinstance(a, dict) and a.get('name') == 'navigate' and isinstance(a.get('input'), dict)]
    urls = [u for u in urls if u]
    return ['nav'] + urls if urls else None

def words(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return '\n'.join(str(c.get('text') or '') for c in content if isinstance(c, dict))
    return ''

def when(ts):
    try:
        return int(datetime.datetime.fromisoformat(ts.replace('Z', '+00:00')).timestamp() * 1000)
    except Exception:
        return 0

def put(items, kind, at, title, t):
    # A page that was opened is listed once, as opened, however often it was tried or came up.
    rank = {'found': 0, 'fail': 1, 'open': 2, 'file': 2}
    had = items.get(at)
    if had and rank[had[0]] > rank[kind]:
        return
    items[at] = [kind, (title or (had[1] if had else '') or '')[:200], t]

def took(items, want, is_error, text, t):
    kind = want[0]
    if kind == 'file':
        if not is_error:
            put(items, 'file', want[1], '', t)
    elif kind == 'page':
        head = text[:600]
        bad = is_error or re.match(r'\s*(The server returned HTTP [45]|REDIRECT DETECTED)', head)
        m = re.search(r'^title: *"?(.+?)"?$', head, re.M)
        put(items, 'fail' if bad else 'open', want[1], m.group(1) if m and not bad else '', t)
    elif kind == 'nav':
        for url in want[1:]:
            put(items, 'fail' if is_error else 'open', url, '', t)
    elif kind == 'search' and not is_error:
        for m in re.finditer(r'^Links: (?=\[)', text, re.M):
            try:
                found = json.JSONDecoder().raw_decode(text, m.end())[0]
            except ValueError:
                continue
            for hit in found:
                url = web(hit.get('url')) if isinstance(hit, dict) else None
                if url:
                    put(items, 'found', url, hit.get('title') if isinstance(hit.get('title'), str) else '', t)

def look(path, row):
    size = os.path.getsize(path)
    if size < row['offset']:
        row.update(offset=0, pending={}, items={})
    if size == row['offset']:
        return
    pending, items = row['pending'], row['items']
    with open(path, 'rb') as f:
        f.seek(row['offset'])
        for raw in f:
            if not raw.endswith(b'\n'):
                break
            row['offset'] += len(raw)
            if not (b'"tool_use"' in raw and any(m in raw for m in MARKS)) and not (pending and b'"tool_result"' in raw):
                continue
            try:
                e = json.loads(raw)
            except ValueError:
                continue
            m = e.get('message') if isinstance(e, dict) else None
            content = m.get('content') if isinstance(m, dict) else None
            if not isinstance(content, list):
                continue
            for b in content:
                if not isinstance(b, dict):
                    continue
                if b.get('type') == 'tool_use':
                    want = wanted(str(b.get('name')), b.get('input'))
                    if want:
                        pending[str(b.get('id'))] = want
                elif b.get('type') == 'tool_result':
                    want = pending.pop(str(b.get('tool_use_id')), None)
                    if want:
                        took(items, want, b.get('is_error') is True, words(b.get('content')), when(e.get('timestamp')))

paths = {}
main = os.path.join(proj, sid + '.jsonl')
if os.path.isfile(main):
    paths[main] = 'main'
for p in glob.glob(os.path.join(proj, sid, 'subagents', '**', 'agent-*.jsonl'), recursive=True):
    paths[p] = os.path.basename(p)[len('agent-'):-len('.jsonl')]
files = cache['files']
out = {}
for p, owner in paths.items():
    row = files.setdefault(p, {'offset': 0, 'pending': {}, 'items': {}})
    try:
        look(p, row)
    except OSError:
        continue
    if not row['items']:
        continue
    if 'label' not in row:
        row['label'] = ''
        try:
            with open(p[:-len('.jsonl')] + '.meta.json') as f:
                row['label'] = str(json.load(f).get('description') or '')[:80]
        except Exception:
            pass
    counts, items = {}, []
    for at, (kind, title, t) in sorted(row['items'].items(), key=lambda x: -x[1][2]):
        counts[kind] = counts.get(kind, 0) + 1
        if counts[kind] <= PER_KIND:
            items.append(dict({'kind': kind, 'at': at, 't': t}, **({'title': title} if title else {})))
    out[owner] = {'label': row['label'], 'last': max(i['t'] for i in items), 'counts': counts, 'items': items}
for p in list(files):
    if p not in paths:
        del files[p]
newest = sorted((o for o in out if o != 'main'), key=lambda o: -out[o]['last'])
for o in newest[MAX_OWNERS:]:
    del out[o]

os.makedirs(cache_dir, exist_ok=True)
fd, tmp = tempfile.mkstemp(dir=cache_dir)
with os.fdopen(fd, 'w') as f:
    json.dump(cache, f)
os.replace(tmp, cache_path)
# This script's own notes on sessions not looked at for two weeks go; they are made again if needed.
for p in glob.glob(os.path.join(cache_dir, 'sources-*.json')):
    try:
        if time.time() - os.path.getmtime(p) > 14 * 86400:
            os.unlink(p)
    except OSError:
        pass
print(json.dumps(out))
`

/** Reads the script's output; undefined when it is not what the script prints. */
export function parseSources(stdout: string): Record<string, SourceOwner> | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const out: Record<string, SourceOwner> = {}
  for (const [id, v] of Object.entries(raw as Record<string, Partial<SourceOwner> | null>)) {
    if (!v || !Array.isArray(v.items) || typeof v.counts !== 'object' || v.counts === null) return undefined
    const items = v.items.filter(i => i && typeof i.at === 'string' && KINDS.includes(i.kind))
    out[id] = { label: typeof v.label === 'string' ? v.label : '', last: typeof v.last === 'number' ? v.last : 0, counts: v.counts, items }
  }
  return out
}
