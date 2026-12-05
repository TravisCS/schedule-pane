import type { TokenLog } from '../types'

/**
 * Keeps ~/Documents/Claude Build Reports/token_log.csv current as projects move along:
 * appends a row for every finished Workflow run in any Claude Code project
 * (~/.claude/projects/<project>/<session>/workflows/wf_*.json) that the log doesn't
 * name yet (by "run wf_…" in its notes), then prints a summary for the pane.
 *
 * argv: none. Prints one JSON object (TokenLog without checkedAt).
 */
export const TOKENLOG_PY = String.raw`
import csv, glob, json, os, re, datetime
LOG = os.path.expanduser('~/Documents/Claude Build Reports/token_log.csv')
HEAD = ['date', 'session/project', 'task', 'model', 'agent_count', 'total_tokens', 'tool_uses', 'duration_min', 'notes']
MODELS = {'claude-opus-5-5': 'Opus 5.5', 'claude-fable-5-1': 'Fable 5.1', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-haiku-5-5': 'Haiku 5.5'}
os.makedirs(os.path.dirname(LOG), exist_ok=True)
rows = []
if os.path.exists(LOG):
    with open(LOG, newline='') as f:
        # Blank lines are dropped and short rows padded, so a hand edit cannot stop the log.
        rows = [r + [''] * (len(HEAD) - len(r)) for r in list(csv.reader(f))[1:] if any(c.strip() for c in r)]
# The runs already logged, by the exact id each row's notes name.
logged = {m for r in rows for m in re.findall(r'\brun (wf_[\w-]+)', r[8])}
cwd_cache = {}
def project(session_file):
    if session_file in cwd_cache: return cwd_cache[session_file]
    # The folder the session was last in (a session can move from a scratch folder into a project).
    name = ''
    try:
        with open(session_file, 'rb') as f:
            for line in f:
                if b'"cwd"' not in line: continue
                try: e = json.loads(line)
                except Exception: continue
                c = e.get('cwd') if isinstance(e, dict) else None
                if c: name = 'scratch' if 'scratch-workspaces' in c else os.path.basename(c.rstrip('/')).replace('-', ' ').replace('_', ' ')
    except OSError: pass
    cwd_cache[session_file] = name or 'unknown'
    return cwd_cache[session_file]
added = []
for w in sorted(glob.glob(os.path.expanduser('~/.claude/projects/*/*/workflows/wf_*.json'))):
    # A run file that cannot be read or holds odd values is skipped, not the whole log.
    try:
        with open(w) as f: d = json.load(f)
        run = str(d.get('runId') or os.path.basename(w)[:-5])
        status = d.get('status')
        if status in (None, 'running') or run in logged: continue
        sdir = os.path.dirname(os.path.dirname(w))
        start = datetime.datetime.fromtimestamp(int(d.get('startTime') or 0) / 1000)
        row = [start.strftime('%Y-%m-%d'), project(sdir + '.jsonl'), 'Workflow: ' + str(d.get('workflowName') or run),
               MODELS.get(d.get('defaultModel'), str(d.get('defaultModel') or '')), str(d.get('agentCount') or ''), str(d.get('totalTokens') or ''),
               str(d.get('totalToolCalls') or ''), str(round(int(d.get('durationMs') or 0) / 60000, 1)), str(status) + '; run ' + run]
    except Exception: continue
    rows.append(row); added.append(row); logged.add(run)
if added or not os.path.exists(LOG):
    rows.sort(key=lambda r: r[0])
    tmp = LOG + '.tmp'
    with open(tmp, 'w', newline='') as f:
        c = csv.writer(f); c.writerow(HEAD); c.writerows(rows)
    os.replace(tmp, LOG)
def num(s):
    try: return int(float(s))
    except Exception: return 0
projects = {}
for r in rows:
    p = projects.setdefault(r[1] or 'unknown', {'project': r[1] or 'unknown', 'runs': 0, 'tokens': 0, 'agents': 0, 'last': ''})
    p['runs'] += 1; p['tokens'] += num(r[5]); p['agents'] += num(r[4]); p['last'] = max(p['last'], r[0])
recent = [dict(date=r[0], project=r[1], task=r[2], model=r[3], agents=num(r[4]), tokens=num(r[5]), minutes=r[7], notes=r[8]) for r in rows[-8:]][::-1]
print(json.dumps(dict(path=LOG, runs=len(rows), tokens=sum(num(r[5]) for r in rows), unlogged=sum(1 for r in rows if not r[5]),
                      added=len(added), projects=sorted(projects.values(), key=lambda p: (-p['tokens'], p['project'])), recent=recent)))
`

const text = (v: unknown) => (typeof v === 'string' ? v : '')
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const rowsOf = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [])

/** Reads the logger's output, every field checked; undefined when it is not what the logger prints. */
export function parseTokenLog(stdout: string, checkedAt: number): TokenLog | undefined {
  try {
    const r = JSON.parse(stdout) as Record<string, unknown>
    if (typeof r.runs !== 'number' || !Array.isArray(r.projects) || !Array.isArray(r.recent)) return undefined
    return {
      path: text(r.path),
      runs: count(r.runs),
      tokens: count(r.tokens),
      unlogged: count(r.unlogged),
      added: count(r.added),
      projects: rowsOf(r.projects).map(p => ({ project: text(p.project) || 'unknown', runs: count(p.runs), tokens: count(p.tokens), agents: count(p.agents), last: text(p.last) })),
      recent: rowsOf(r.recent).map(x => ({
        date: text(x.date),
        project: text(x.project),
        task: text(x.task),
        model: text(x.model),
        agents: count(x.agents),
        tokens: count(x.tokens),
        minutes: text(x.minutes),
        notes: text(x.notes),
      })),
      checkedAt,
    }
  } catch {
    return undefined
  }
}
