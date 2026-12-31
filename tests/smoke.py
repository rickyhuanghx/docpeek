"""smoke.py [HOW_MANY_OF_EACH] [PYTHON]: every reader over real files on this Mac. Each must answer with content or a worded refusal.

Reads only, and prints file names for failures alone, so nothing of what the files say leaves the machine."""
import collections, json, os, random, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
here = os.path.dirname(os.path.abspath(__file__)); cli = os.path.join(here, '..', 'tools', 'peek.py')
many = int(sys.argv[1]) if len(sys.argv) > 1 else 60; python = sys.argv[2] if len(sys.argv) > 2 else 'python3'
random.seed(7)


def listed(ext):
    out = subprocess.run(['/usr/bin/mdfind', '-onlyin', os.path.expanduser('~'), 'kMDItemFSName == "*.%s"c' % ext], capture_output=True, text=True).stdout.splitlines()
    out = [f for f in out if '/node_modules/' not in f and '/Library/' not in f and not os.path.basename(f).startswith(('~$', '.'))]
    return random.sample(out, min(many, len(out)))


def one(path):
    t = time.time()
    try:
        ran = subprocess.run([python, '-IS', '-B', cli, 'load', path], capture_output=True, text=True, timeout=30)
    except subprocess.TimeoutExpired:
        return path, 'FAILED', 'over 30 s', 30, 0
    took = time.time() - t
    try:
        d = json.loads(ran.stdout)
    except ValueError:
        return path, 'FAILED', (ran.stderr.strip().splitlines() or ['no output'])[-1], took, 0
    if d.get('error'):
        return path, 'refused', d['error'], took, 0
    size = len(d['blocks']) or len((d.get('grid') or {}).get('rows', []))
    return path, 'warned' if d['warn'] else 'read' if size else 'EMPTY', d['warn'] or '', took, len(ran.stdout)


files = [f for ext in ('pdf', 'xlsx', 'pptx', 'docx') for f in listed(ext)]
random.shuffle(files)
by = collections.defaultdict(list)
with ThreadPoolExecutor(8) as pool:
    for r in pool.map(one, files):
        by[r[0].rsplit('.', 1)[1].lower()].append(r)
for ext, rows in sorted(by.items()):
    times = sorted(r[3] for r in rows)
    print(ext, len(rows), dict(collections.Counter(r[1] for r in rows)), 'median %.2fs, 95th %.2fs, worst %.2fs, largest answer %d KB' % (times[len(times) // 2], times[int(len(times) * .95)], times[-1], max(r[4] for r in rows) // 1024))
    for r in rows:
        if r[1] in ('FAILED', 'EMPTY') or r[3] > 4:
            print('   ', r[1], '%.1fs' % r[3], r[2][:140], '|', r[0][-90:])
    for said, n in collections.Counter(r[2] for r in rows if r[1] in ('refused', 'warned')).items():
        print('    %d x %s' % (n, said))
