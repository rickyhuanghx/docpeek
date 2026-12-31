#!/usr/bin/env python3
"""The panel's hands: finds files, reads them, and hands them to the Mac. Standard library only; never writes to a file it reads.
All but `open`, `reveal` and `app` run where the Mac lets them write no file, use no network and start no app: see `shut_in`.

  peek.py recent KIND [N]              newest files of a kind (all, pdf, word, sheets, slides)
  peek.py find KIND WORDS...           a path, or newest files with every word in their name, or in their folder's
  peek.py inside KIND WORDS...         newest files that say those words, and the first place they do
  peek.py load PATH [--around N]                 a page, slide or section and those beside it
  peek.py load PATH [--sheet N] [--start N | --until N | --row N]
  peek.py load PATH --tell 1           a Word file, and the words of all its paragraphs
  peek.py load PATH --was 1            stdin {"texts"}: a Word file, with what changed since it had those paragraphs
  peek.py search PATH WORDS...         where the words stand
  peek.py app PATH                     the app that opens it
  peek.py open|reveal PATH               in its app; in Finder
  peek.py paths                        stdin {"text"}: the previewable files a message names
  peek.py texts                        stdin {"paths", "text", "have"}: the paragraphs of the Word files given or named, to tell changes by
"""
import ctypes, glob, json, os, re, signal, subprocess, sys, time, urllib.parse
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from readers import docx, pdf, pptx, xlsx  # noqa: E402
from readers.common import HELPERS, Refused, check, clean, size  # noqa: E402

HOME = os.path.expanduser('~')
KINDS = {'pdf': (pdf, ('pdf',)), 'word': (docx, ('docx', 'docm')), 'sheets': (xlsx, ('xlsx', 'xlsm')), 'slides': (pptx, ('pptx', 'pptm', 'ppsx'))}
EXTS = {ext: kind for kind, (_, exts) in KINDS.items() for ext in exts}
OLDER = {'doc': 'Word', 'xls': 'Excel', 'ppt': 'PowerPoint', 'xlsb': 'Excel'}
OPEN = '/usr/bin/open'
# A name with one of these could move the cursor, or run as a command where its path is pasted.
ODD = re.compile('[\x00-\x1f\x7f-\x9f\u2028\u2029]')
# Asking for a file here can make the Mac look up another computer by its name.
AFAR = re.compile(r'/+(net|home|Network)/')
SKIP = re.compile(r'/(node_modules|\.[^/]+|Library|site-packages|dist-packages|__pycache__)/')


def kind_of(path):
    return EXTS.get(os.path.splitext(path)[1][1:].lower())


def document(path):
    """The document a path leads to, by its own path, or None. A name proves nothing: `report.pdf` can be a link to a program,
    which the Mac would then start, or a pipe that never ends. So it is what the path leads to that must be a file of a kind shown here."""
    try:
        true = os.path.realpath(path)
        return true if kind_of(path) and kind_of(true) and os.path.isfile(true) and not ODD.search(path + true) else None
    except (OSError, ValueError):
        return None


def real(path):
    path = os.path.abspath(os.path.expanduser(path))
    if not os.path.exists(path):
        raise Refused('That file is gone: %s' % path.replace(HOME, '~'))
    true = document(path)
    if true is None:
        raise Refused(why_not(path))
    return true


def why_not(path):
    """Why a file that is there cannot be previewed."""
    name = os.path.basename(path)
    if ODD.search(path):
        return 'That name has characters in it that no name should have, so peek leaves the file alone.'
    if kind_of(path):
        return '%s is a link to something else, or not a file, so peek leaves it alone.' % name
    older = OLDER.get(os.path.splitext(path)[1][1:].lower())
    return '%s is in an older %s format, which cannot be previewed here.' % (name, older) if older else 'Only PDF, Word, Excel and PowerPoint files can be previewed.'


def spelled(text, isNear=False):
    """A path as people paste or drag it: quoted, escaped, with ~ or file://. `isNear`: nobody typed it, so no other computer is asked for it."""
    text = text.strip().strip('"\'`')
    if text.startswith('file://'):
        text = urllib.parse.unquote(urllib.parse.urlparse(text).path)
    for one in (text, re.sub(r'\\(.)', r'\1', text)):
        path = os.path.abspath(os.path.expanduser(one))
        if not (isNear and AFAR.match(path)) and os.path.isfile(path):
            return path
    return None


def age(then, now=None):
    s = max(0, (now or time.time()) - then)
    for length, word in ((86400 * 365, 'year'), (86400, 'day'), (3600, 'hour'), (60, 'min')):
        if s >= length:
            n = int(s // length)
            return '%d %s%s ago' % (n, word, 's' if n > 1 and word != 'min' else '')
    return 'just now'


def row(path):
    st = os.stat(path)
    return {'path': path, 'name': clean(os.path.basename(path)), 'folder': clean(os.path.dirname(path).replace(HOME, '~', 1)) + '/', 'kind': kind_of(path),
            'age': age(st.st_mtime), 'mtime': st.st_mtime, 'size': size(st.st_size)}


def dated(path):
    said = row(path)
    return {**said, 'day': time.strftime('%a %-d %b %Y', time.localtime(said['mtime']))}


def bare(word):
    """A word as it may stand in a Spotlight query."""
    return re.sub(r'["\\*]', '', word)


def candidates(kind, words, days=None):
    exts = KINDS[kind][1] if kind in KINDS else tuple(EXTS)
    query = '(%s)' % ' || '.join('kMDItemFSName == "*.%s"c' % e for e in exts)
    # One word in the name is enough for Spotlight; the others may be in the folder's name.
    # A letter or a number alone is in so many names that asking for it takes longer than leaving it to the check below.
    if words:
        long = [w for w in words if len(w) > 2 or not w.isascii()] or words
        query += ' && (%s)' % ' || '.join('kMDItemFSName == "*%s*"cd' % bare(w) for w in long)
    if days:
        query += ' && kMDItemFSContentChangeDate >= $time.now(-%d)' % (days * 86400)
    found = []
    try:
        found = subprocess.run(['/usr/bin/mdfind', '-onlyin', HOME, query], capture_output=True, text=True, timeout=8).stdout.splitlines()
    except (subprocess.TimeoutExpired, OSError):
        pass
    # Spotlight can lag or be off, so the usual folders are looked through as well.
    for folder in {os.getcwd(), *(os.path.join(HOME, x) for x in ('Documents', 'Desktop', 'Downloads'))}:
        for ext in exts:
            found += glob.glob(os.path.join(glob.escape(folder), '*.' + ext))
    rows = []
    for f in set(found):
        name = os.path.basename(f)
        short = f.replace(HOME, '', 1).lower()
        if name.startswith(('~$', '.')) or SKIP.search(f) or not all(w.lower() in short for w in words) or words and not any(w.lower() in name.lower() for w in words):
            continue
        true = document(f)
        if true:
            try:
                rows.append((os.stat(true).st_mtime, true))
            except OSError:
                pass
    return [f for _, f in sorted(set(rows), reverse=True)]


def recent(kind, n):
    for days in (14, 120, None):
        found = candidates(kind, [], days)
        if len(found) >= n or days is None:
            return {'files': [row(f) for f in found[:n]]}


def search(kind, text):
    path = spelled(text)
    if path:
        return {'files': [row(real(path))], 'exact': True}
    if re.match(r'(~|/|\.\.?/|file:)', text.strip().strip('"\'`')):
        raise Refused('There is no file at %s' % text.strip())
    words = [w for w in re.split(r'\s+', text.strip().strip('"\'`')) if w]
    found = [f for f in candidates(kind, words)]
    whole = ' '.join(words).lower()

    def rank(path):
        name = os.path.basename(path).lower()
        return 0 if whole in (name, os.path.splitext(name)[0]) else 1 if all(w.lower() in name for w in words) else 2
    found.sort(key=rank)
    return {'files': [row(f) for f in found[:20]]}


def inside(kind, text):
    """The newest files that say these words. Spotlight names those that may (`of` counts them); each is then read, so that every one listed does."""
    exts = KINDS[kind][1] if kind in KINDS else tuple(EXTS)
    words = ' '.join(bare(text).split())
    if not words:
        return {'files': [], 'of': 0}
    # In this order and next to each other: a phrase of common words would otherwise bring up thousands of files.
    query = '(%s) && %s' % (' || '.join('kMDItemFSName == "*.%s"c' % e for e in exts), 'kMDItemTextContent == "%s*"cdw' % words)
    try:
        found = subprocess.run(['/usr/bin/mdfind', '-onlyin', HOME, query], capture_output=True, text=True, timeout=8).stdout.splitlines()
    except (subprocess.TimeoutExpired, OSError):
        found = []
    rows = []
    for f in found:
        try:
            if not SKIP.search(f) and not os.path.basename(f).startswith(('~$', '.')) and document(f):
                rows.append((os.stat(f).st_mtime, document(f)))
        except OSError:
            pass
    end = time.time() + 6

    def read(path):
        if time.time() > end:
            return None
        try:
            said = KINDS[kind_of(path)][0].find(path, text)
        except Exception:  # one file that cannot be read never hides the others
            return None
        if not said['hits']:
            return None
        one = said['hits'][0]
        return {**row(path), 'matches': said['total'], 'said': [one['pre'], one['hit'], one['post']]}
    with ThreadPoolExecutor(4) as pool:
        said = list(pool.map(read, [f for _, f in sorted(rows, reverse=True)[:24]]))
    return {'files': [one for one in said if one][:12], 'of': len(rows)}


# Words that say nothing about which file is meant. What is left is looked for in names, folders and texts.
SMALL = set('''a an and any are at be been by can could did do does for from get had has have her his how i if in into is it its just last latest look
me most my new newest of off old oldest on one open or our out peek please recent recently see show some something that the their them then there these they thing
this those to today up us was we were what when where which who with would yesterday you your file files doc docs document documents pdf word excel powerpoint
sheet spreadsheet deck slides about made make making wrote written write worked working sent week month'''.split())


def pool(kind, text, most=220):
    """Files that a description may mean, newest first, for someone who knows the person's words to choose from: those with one of
    its words in the name or a folder's name, those that say all of its words, and the newest of every folder.
    A folder gives a few at most, and so does the one above it, or a library with a folder for each article would fill the list."""
    words = list(dict.fromkeys(w for w in re.findall(r'[^\W_]+', text.lower()) if w not in SMALL and (len(w) > 2 or w.isdigit() or not w.isascii())))[:8]
    # A plural finds the singular too.
    stems = [w[:-1] if len(w) > 4 and w.endswith('s') and not w.endswith('ss') else w for w in words]
    with ThreadPoolExecutor(2) as two:
        said = two.submit(saying, [w for w in stems if len(w) > 2 or not w.isascii()])
        every = candidates(kind, [])
        said = said.result()
    picked, folders = {}, {}
    # Where people keep what they made themselves, loose files are worth more places.
    homes = {os.path.join(HOME, x): 4 for x in ('Documents', 'Desktop', 'Downloads')}

    def take(paths, each, n):
        for f in paths:
            if n <= 0:
                return
            folder = os.path.dirname(f)
            above = os.path.dirname(folder) + '/*'
            if f in picked or folders.get(folder, 0) >= each * homes.get(folder, 1) or folders.get(above, 0) >= each * 2 and above.count('/') > HOME.count('/') + 2:
                continue
            picked[f] = True
            for one in (folder, above):
                folders[one] = folders.get(one, 0) + 1
            n -= 1
    if stems:
        # Most of the words first; `sorted` keeps the newest first among equals. A number is one only when it stands alone, not in a date.
        tests = [re.compile(r'(?<![\d-])%s(?![\d-])' % w if w.isdigit() else re.escape(w)) for w in stems]

        def score(f):
            short, name = f.replace(HOME, '', 1).lower(), os.path.basename(f).lower()
            return sum(bool(one.search(short)) + bool(one.search(name)) for one in tests)
        marks = {f: score(f) for f in every}
        take(sorted((f for f in every if marks[f]), key=lambda f: -marks[f]), 6, most * 3 // 10)
        take([f for f in every if marks[f]], 4, most * 2 // 10)
        take([f for f in every if f in said], 4, most * 2 // 10)
    take(every, 4, most - len(picked))
    return {'files': [dated(f) for f in every if f in picked], 'today': time.strftime('%A %-d %B %Y, %H:%M')}


def saying(words):
    """The files that have all of these words in their text, in any order, as Spotlight has them."""
    if not words:
        return set()
    query = '(%s) && %s' % (' || '.join('kMDItemFSName == "*.%s"c' % e for e in EXTS), ' && '.join('kMDItemTextContent == "%s*"cdw' % bare(w) for w in words))
    try:
        return set(subprocess.run(['/usr/bin/mdfind', '-onlyin', HOME, query], capture_output=True, text=True, timeout=6).stdout.splitlines())
    except (subprocess.TimeoutExpired, OSError):
        return set()


# One answer to the panel holds 4 MB, counted as it is sent. Words kept to tell changes by are left out where they do not fit.
TOLD = 4_000_000


def load(path, **window):
    path = real(path)
    before = stamp(path)
    said = KINDS[kind_of(path)][0].load(path, **window)
    words = said.pop('texts', None)
    if words is not None and stamp(path) == before and len(json.dumps(words)) + len(json.dumps(said)) < TOLD:
        said['words'] = {'stamp': before, 'texts': words}
    return {**row(path), **said}


def stamp(path):
    st = os.stat(path)
    return '%d:%d' % (st.st_mtime_ns // 10 ** 6, st.st_size)


def texts(paths=(), text='', have=(), most=4, room=TOLD):
    """The Word files given, or named in a prompt or a command, with the words of each paragraph as they are now. `have`: those known already.
    One that is being written meanwhile, or is very long, is left out: what cannot be told for sure is not told."""
    found = [path for path in map(document, paths) if path]
    if text:
        found += names(text)
        for folder in re.findall(r"""\bcd\s+("[^"\n]+"|'[^'\n]+'|(?:\\.|[^\s;&|"'])+)""", text)[:3]:
            folder = os.path.abspath(os.path.expanduser(re.sub(r'\\(.)', r'\1', folder.strip('"\''))))
            if not AFAR.match(folder) and os.path.isdir(folder):  # later names count from there
                os.chdir(folder)
                found += names(text)
    out = []
    for path in [f for f in dict.fromkeys(found) if kind_of(f) == 'word' and f not in have][:most]:
        try:
            before = stamp(path)
            said = docx.texts(path)
            weight = len(json.dumps(said))
            if stamp(path) == before and weight < room:
                room -= weight
                out.append({**row(path), 'stamp': before, 'texts': said})
        except Exception:  # whatever is wrong with one file, the others are still read
            continue
    return {'files': out, 'named': [f for f in dict.fromkeys(found) if kind_of(f) == 'word'][:20]}


def opener(*args):
    """Through the Mac's own `open`; `tests/copy.sh` puts a stand-in there, so that no app starts in a test."""
    ran = subprocess.run([OPEN, *args], capture_output=True, text=True, timeout=15)
    if ran.returncode:
        raise Refused((ran.stderr.strip().splitlines() or ['The Mac could not open it.'])[0])
    return {}


def set_apart(path):
    """Whether this one file is set to open in an app of its own, by a mark that travels with it in an archive. Then `open` would start
    whatever that names, Terminal or a program beside the file, and not the app that opens every other file of its kind."""
    try:
        return ctypes.CDLL(None).getxattr(os.fsencode(path), b'com.apple.LaunchServices.OpenWith', None, ctypes.c_size_t(0), 0, 0) > 0
    except (OSError, AttributeError):
        return False


def app(path):
    js = ('ObjC.import("AppKit"); function run(a) { const u = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.fileURLWithPath(a[0]));'
          ' return u.isNil() ? "" : ObjC.unwrap(u.lastPathComponent) }')
    said = subprocess.run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', js, path], capture_output=True, text=True, timeout=10).stdout.strip()
    return {'app': re.sub(r'\.app$', '', said).replace('Microsoft ', '') or None}


NAMED = re.compile(r'\]\(<?([^)>\n]+?)>?\)|`([^`\n]+)`|"([^"\n]+)"|((?:~|\.{0,2})/[^\s`"\'<>|]+(?:\\ [^\s`"\'<>|]+)*)|([\w.-]+(?:/[\w.-]+)*)')


def paths(text):
    """Files a message names, last named first."""
    return {'files': [row(f) for f in names(text)[:6]]}


def chat(texts, most=12):
    """Files a chat names, last named first. `turn` is 0 for those of the last message that names any, 1 for the one before."""
    found, turn = {}, 0
    for text in reversed(texts):
        named = names(text)
        for f in named:
            found.setdefault(f, turn)
        turn += bool(named)
        if len(found) >= most:
            break
    return {'files': [{**dated(f), 'turn': n} for f, n in list(found.items())[:most]]}


def spaced(line, ends):
    """Names with spaces that nothing marks off, as in "it is Tides/Why it is late.docx": the most words before each ending that make a file."""
    found, start = [], 0
    for m in list(re.finditer(r'\.(?:%s)\b' % ends, line, re.I))[-60:]:
        piece, start = line[start:m.end()], m.end()
        for at in [w.start() for w in re.finditer(r'(?<!\S)\S', piece)][-14:]:
            one = piece[at:].lstrip('*([<`"\'\u201c\u2018')
            if spelled(one, True):
                found.append(one)
                break
    return found


def names(text):
    """Paths in a message, last named first, of files that exist and can be previewed."""
    ends = '|'.join(EXTS)
    found = []
    for line in text[-20000:].splitlines():
        if not re.search(r'\.(%s)\b' % ends, line, re.I):
            continue
        tries = [next(g for g in m.groups() if g) for m in NAMED.finditer(line)]
        tries += re.findall(r'((?:~|/)[^`"<>|\n]*?\.(?:%s))\b' % ends, line, re.I)  # an unquoted path with spaces
        whole = spaced(line, ends)
        tries = [one for one in tries if not any(name.endswith(' ' + one) for name in whole)] + whole  # not a.pdf where "plan a.pdf" is named
        for one in tries:
            one = one.strip().rstrip('.,;:')
            path = document(spelled(urllib.parse.unquote(one) if '%20' in one else one, True) or '')
            if path:
                found = [f for f in found if f != path] + [path]
    return found[::-1]


def shut_in():
    """Gives up, for this process and those it starts, what reading does not need: writing files, the network, the clipboard, starting any
    program but the two the readers use, and having the Mac start an app or do something in one. That leaves a flaw in a parser little to do
    harm with. Where the Mac has no such lock, or this runs inside another one, reading goes on without."""
    rules = b'''(version 1) (allow default) (deny network*) (deny file-write*) (allow file-write* (literal "/dev/null") (literal "/dev/dtracehelper"))
        (deny process-exec*) (allow process-exec* (literal "/usr/bin/osascript") (literal "/usr/bin/mdfind"))
        (deny lsopen) (deny appleevent-send) (deny mach-lookup (global-name "com.apple.pasteboard.1"))'''
    try:
        lock = ctypes.CDLL('/usr/lib/libsandbox.1.dylib').sandbox_init
        lock.argtypes, lock.restype = [ctypes.c_char_p, ctypes.c_uint64, ctypes.POINTER(ctypes.c_char_p)], ctypes.c_int
        return lock(rules, 0, ctypes.byref(ctypes.c_char_p())) == 0
    except (OSError, AttributeError):
        return False


def ended(*_):
    for one in list(HELPERS):
        one.kill()
    os._exit(1)


def main(argv):
    cmd, rest = argv[0], argv[1:]
    if cmd not in ('open', 'reveal', 'app'):
        shut_in()
        signal.signal(signal.SIGALRM, check)
        signal.signal(signal.SIGTERM, ended)
        signal.setitimer(signal.ITIMER_REAL, 0.25, 0.25)
    if cmd == 'recent':
        return recent(rest[0], int(rest[1]) if len(rest) > 1 else 20)
    if cmd == 'find':
        return search(rest[0], ' '.join(rest[1:]))
    if cmd == 'inside':
        return inside(rest[0], ' '.join(rest[1:]))
    if cmd == 'pool':
        return pool(rest[0], ' '.join(rest[1:]))
    if cmd == 'paths':
        return paths(json.load(sys.stdin)['text'])
    if cmd == 'chat':
        return chat(json.load(sys.stdin)['texts'])
    if cmd == 'texts':
        return texts(**json.load(sys.stdin))
    path = rest[0]
    if cmd == 'load':
        aim = {name.lstrip('-'): int(n) for name, n in zip(rest[1::2], rest[2::2])}
        return load(path, **{**aim, **({'was': json.load(sys.stdin)['texts']} if aim.pop('was', 0) else {})})
    path = real(path)
    if cmd == 'search':
        return KINDS[kind_of(path)][0].find(path, ' '.join(rest[1:]))
    if cmd == 'app':
        return app(path)
    if cmd == 'open':
        if set_apart(path):
            raise Refused('this file is set to open in %s, whatever opens others like it. If that is right, open it from Finder.' % (app(path)['app'] or 'an app of its own'))
        return opener(path)
    if cmd == 'reveal':
        return opener('-R', path)
    raise SystemExit('unknown command: ' + cmd)


if __name__ == '__main__':
    try:
        said = main(sys.argv[1:])
    except Refused as e:
        said = {'error': str(e)}
    except PermissionError as e:
        said = {'error': 'The Mac does not let this terminal read that file: %s' % (e.filename or '')}
    except OSError as e:
        said = {'error': '%s: %s' % (e.strerror or 'File error', e.filename or '')}
    except Exception as e:  # MemoryError and RecursionError among them
        said = {'error': {'RecursionError': 'This file is nested too deeply to read, so peek stopped.', 'MemoryError': 'This file takes too much memory to read, so peek stopped.'}
                .get(type(e).__name__, 'This file could not be read (%s).' % type(e).__name__)}
    signal.setitimer(signal.ITIMER_REAL, 0)
    if said.get('error'):
        said['error'] = clean(said['error'])[:400]
    sys.stdout.write(json.dumps(said, ensure_ascii=True))
