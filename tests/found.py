"""found.py DIR : what a search and the readers hand to the panel, on the files that fixtures.py made in DIR."""
import json, os, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__)); cli = os.path.join(here, '..', 'tools', 'peek.py')
sys.path.insert(0, os.path.join(here, '..', 'tools'))
from readers.common import MOST, find_units  # noqa: E402
bad = 0


def check(title, got, want):
    global bad
    bad += got != want
    print('ok  ' if got == want else 'FAIL', title, '' if got == want else '%r, not %r' % (got, want))


def search(name, words):
    return json.loads(subprocess.run([sys.executable, '-IS', '-B', cli, 'search', os.path.join(sys.argv[1], name), words], capture_output=True, text=True).stdout)


where = lambda said: [(h['u'], h.get('r')) for h in said['hits']]
check('a PDF, by page', where(search('Harbour survey.pdf', 'NEEDLE')), [(3, None), (9, None)])
check('a sheet, by row', where(search('Harbour readings.xlsx', 'needle')), [(1, 300)])
check('a column by its heading', [(h['k'], h['c'], h['hit']) for h in search('Harbour readings.xlsx', 'remarks')['hits']], [(0, 6, 'Remarks')])
check("a speaker's notes", where(search('Harbour deck.pptx', 'hides in the notes')), [(8, None)])
check('a comment', len(search('Harbour notes.docx', 'against the log')['hits']), 4)
many = search('Harbour survey.pdf', 'the')
check('more than one list holds', (len(many['hits']), many['total'] > MOST, many['held']), (MOST, True, 30))
check('nothing', search('Harbour survey.pdf', 'zzqq'), {'hits': [], 'total': 0, 'held': 0})
one = find_units(['a \u201cquoted\u201d  word\nhere', ''], '"quoted" word')
check('quotes and line ends do not matter', [(h['pre'], h['hit'], h['post']) for h in one['hits']], [('a ', '\u201cquoted\u201d word', ' here')])
check('a letter that grows in lower case', [h['hit'] for h in find_units(['\u0130stanbul harbour'], 'harbour')['hits']], ['harbour'])
check('two on one page', [h['n'] for h in find_units(['fog and fog'], 'fog')['hits']], [0, 1])
aligned = lambda name: [b.get('align') for b in json.loads(subprocess.run([sys.executable, '-IS', '-B', cli, 'load', os.path.join(sys.argv[1], name)], capture_output=True, text=True).stdout)['blocks']]
check('where a Word file puts its lines', aligned('Harbour letter.docx'), ['center', 'center', None, 'right', None, None])
check('where a PDF puts its lines', aligned('Harbour article.pdf'), ['center', 'center', None, None, None, None, None])
sys.exit(bad > 0)
