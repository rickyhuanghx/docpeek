"""hostile.py [PYTHON ...]: files made to do harm, each given to the reader. It must answer in words, in time, and within its memory; no program
may start, and the lock on the reader must hold. Everything is made up and goes to a temporary folder. Takes about half a minute.
It tries a copy of the reader in which a stand-in notes what would have been opened, so a failure here starts nothing either.

  python3 tests/hostile.py python3 /usr/bin/python3"""
import concurrent.futures, ctypes, json, os, plistlib, re, shutil, signal, subprocess, sys, tempfile, threading, time, zipfile, zlib
here = os.path.dirname(os.path.abspath(__file__)); mine = os.path.realpath(tempfile.mkdtemp()); cli = os.path.join(mine, 'tools', 'peek.py')
shutil.copytree(os.path.join(here, '..', 'tools'), os.path.join(mine, 'tools')); opened = os.path.join(mine, 'opened.txt'); open(opened, 'w').close()
code = open(cli).read(); assert code.count("\nOPEN = '/usr/bin/open'") == 1, 'no place for the stand-in'
open(cli, 'w').write(code.replace("\nOPEN = '/usr/bin/open'", '\nOPEN = %r' % os.path.join(mine, 'opener')))
open(os.path.join(mine, 'opener'), 'w').write('#!/bin/sh\necho "$@" >> "%s"\n' % opened); os.chmod(os.path.join(mine, 'opener'), 0o755)
work = os.path.realpath(tempfile.mkdtemp()); at = lambda name: os.path.join(work, name)
OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
RELS = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">%s</Relationships>'
rel = lambda n, kind, target: '<Relationship Id="r%s" Type="%s/%s" Target="%s"/>' % (n, OFFICE, kind, target)
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="%s"' % OFFICE
P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="%s"' % OFFICE


def pack(name, parts):
    with zipfile.ZipFile(at(name), 'w', zipfile.ZIP_DEFLATED) as z:
        for part, data in parts.items():
            with z.open(part, 'w', force_zip64=True) as f:
                for piece in [data] if isinstance(data, (str, bytes)) else data:
                    f.write(piece.encode() if isinstance(piece, str) else piece)


def word(name, inner, more={}, rels='', head='', coded='utf-8'):
    inner = [inner] if isinstance(inner, str) else inner
    body = (piece.encode(coded) if coded != 'utf-8' else piece for piece in ['%s<w:document %s><w:body>' % (head, W), *inner, '</w:body></w:document>'])
    pack(name, {'_rels/.rels': RELS % rel(1, 'officeDocument', 'word/document.xml'), 'word/document.xml': body if coded == 'utf-8' else ''.join([head, '<w:document %s><w:body>' % W, *inner, '</w:body></w:document>']).encode(coded),
                'word/_rels/document.xml.rels': RELS % rels, **more})


def book(name, rows, front='', styles=None, strings=None):
    parts = {'_rels/.rels': RELS % rel(1, 'officeDocument', 'xl/workbook.xml'), 'xl/workbook.xml': '<workbook %s><sheets><sheet name="A" sheetId="1" r:id="r1"/></sheets></workbook>' % S,
             'xl/worksheets/sheet1.xml': ['<worksheet %s>%s<sheetData>' % (S, front), *([rows] if isinstance(rows, str) else rows), '</sheetData></worksheet>']}
    rels = rel(1, 'worksheet', 'worksheets/sheet1.xml')
    if styles: parts['xl/styles.xml'] = styles; rels += rel(2, 'styles', 'styles.xml')
    if strings: parts['xl/sharedStrings.xml'] = strings; rels += rel(3, 'sharedStrings', 'sharedStrings.xml')
    pack(name, {**parts, 'xl/_rels/workbook.xml.rels': RELS % rels})


para = '<w:p><w:r><w:t>%s</w:t></w:r></w:p>'
laughs = '<!DOCTYPE x [<!ENTITY a0 "haha">' + ''.join('<!ENTITY a%d "%s">' % (k, '&a%d;' % (k - 1) * 10) for k in range(1, 9)) + ']>'
word('entities that unfold.docx', para % '&a8;', head=laughs)
word('entities in another encoding.docx', para % '&a8;', head='<?xml version="1.0" encoding="UTF-16"?>' + laughs, coded='utf-16')
word('entities after a long comment.docx', para % '&a8;', head='<!--%s-->' % ('x' * 70000) + laughs)
word('a file named by an entity.docx', para % '&x;', head='<!DOCTYPE x [<!ENTITY x SYSTEM "file:///etc/hosts">]>')
word('huge when unpacked.docx', ('<w:p/>' * 100000 for _ in range(480)))
word('as many tags as pass.docx', '<w:p/>' * 3_999_000)
word('very deep.docx', '<w:ins>' * 200000 + '</w:ins>' * 200000)
word('boxes in boxes.docx', '<w:p>' + '<w:r><w:txbxContent><w:p>' * 60 + '<w:r><w:t>x</w:t></w:r>' + '</w:p></w:txbxContent></w:r>' * 60 + '</w:p>')
word('one part named often.docx', '<w:p/>', {'word/comments.xml': '<w:comments %s>%s</w:comments>' % (W, '<w:comment w:id="1"><w:p/></w:comment>' * 200000)}, ''.join(rel(k, 'comments', 'comments.xml') for k in range(5000)))
word('a very wide table.docx', '<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2000000000"/></w:tcPr>%s</w:tc><w:tc>%s</w:tc></w:tr></w:tbl>' % (para % 'a', para % 'b'))
for form in ('lowerRoman', 'lowerLetter'):
    word('a list from four thousand million, %s.docx' % form, '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>item</w:t></w:r></w:p>', {'word/numbering.xml':
         '<w:numbering %s><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="4000000000"/><w:numFmt w:val="%s"/><w:lvlText w:val="%%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>' % (W, form)}, rel(9, 'numbering', 'numbering.xml'))
word('characters that move the cursor.docx', para % 'a\u202eb\u2066c\u200bd\U000e0041e')
book('rows that never close.xlsx', '<row r="1">' * 400000)
book('cells that never close.xlsx', '<row r="1">' + '<c r="A1">' * 300000 + '<v>1</v></row>')
book('tags that never end.xlsx', '<row ' * 400000)
book('one endless tag.xlsx', '<row %s>' % ('a' * 3_000_000))
book('values that never close.xlsx', '<row r="1"><c r="A1">' + '<v>' * 400000 + '</c></row>')
book('columns from below nothing.xlsx', '<row r="1"><c r="A1"><v>1</v></c></row>', '<cols><col min="-2000000000" max="16384" hidden="1"/></cols>')
book('a column past the last.xlsx', '<row r="1"><c r="%s1"><v>1</v></c></row>' % ('Z' * 200000))
book('a row past the last.xlsx', '<row r="%s"><c><v>1</v></c></row>' % ('9' * 3000))
book('a long number format.xlsx', '<row r="1"><c r="A1" s="0"><v>1.5</v></c></row>', styles='<styleSheet %s><numFmts><numFmt numFmtId="200" formatCode="%sx"/></numFmts><cellXfs><xf numFmtId="200"/></cellXfs></styleSheet>' % (S, '0#' * 60000))
book('strings that never close.xlsx', '<row r="1"><c r="A1" t="s"><v>0</v></c></row>', strings='<sst %s>%s</sst>' % (S, '<si>' * 400000))
line = ''.join('<c><v>%d</v></c>' % k for k in range(1000))
book('as large as passes.xlsx', ('<row r="%d">%s</row>' % (k + 1, line) for k in range(190_000_000 // (len(line) + 20))))
shape = '<p:sp><p:nvSpPr><p:cNvPr id="1"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="1e308" y="-1e308"/><a:ext cx="1e999" cy="nan"/></a:xfrm></p:spPr><p:txBody><a:p><a:pPr lvl="999999999"><a:buAutoNum startAt="99999999999"/></a:pPr><a:r><a:rPr sz="9e99"/><a:t>x</a:t></a:r></a:p></p:txBody></p:sp>'
pack('numbers without end.pptx', {'_rels/.rels': RELS % rel(1, 'officeDocument', 'ppt/presentation.xml'), 'ppt/presentation.xml': '<p:presentation %s><p:sldIdLst><p:sldId id="1" r:id="r1"/></p:sldIdLst></p:presentation>' % P,
     'ppt/_rels/presentation.xml.rels': RELS % rel(1, 'slide', 'slides/s.xml'), 'ppt/slides/s.xml': '<p:sld %s><p:cSld><p:spTree>%s</p:spTree></p:cSld></p:sld>' % (P, shape * 3)})
pack('one slide named often.pptx', {'_rels/.rels': RELS % rel(1, 'officeDocument', 'ppt/presentation.xml'), 'ppt/presentation.xml': '<p:presentation %s><p:sldIdLst>%s</p:sldIdLst></p:presentation>' % (P, ''.join('<p:sldId id="%d" r:id="r1"/>' % k for k in range(5000))),
     'ppt/_rels/presentation.xml.rels': RELS % rel(1, 'slide', 'slides/s.xml'), 'ppt/slides/s.xml': '<p:sld %s><p:cSld><p:spTree>%s</p:spTree></p:cSld></p:sld>' % (P, shape.replace('<a:t>x', '<a:t>' + 'x' * 2000) * 20)})
word('packed in another way.docx', para % 'x')
with zipfile.ZipFile(at('packed in another way.docx')) as z: inside = {n: z.read(n) for n in z.namelist()}
with zipfile.ZipFile(at('packed in another way.docx'), 'w', zipfile.ZIP_BZIP2) as z: [z.writestr(n, inside[n] + b' ' * (100 << 20) * n.endswith('document.xml')) for n in inside]
word('a size that is a lie.docx', ('<w:p/>' * 100000 for _ in range(480)))
data = bytearray(open(at('a size that is a lie.docx'), 'rb').read())
for mark, place in ((b'PK\1\2', 24), (b'PK\3\4', 22)):  # the unpacked size, in the list of parts and before the part itself
    k = data.find(mark)
    while k >= 0:
        size = 28 + (mark == b'PK\1\2') * 18
        if b'word/document.xml' == bytes(data[k + size + 2 * (mark == b'PK\3\4'):][:17]): data[k + place:k + place + 4] = (100).to_bytes(4, 'little')
        k = data.find(mark, k + 4)
open(at('a size that is a lie.docx'), 'wb').write(data)


def pdf(name, text, pages=1, high=800):
    packed = zlib.compress(text, 9); page = b'<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 %d]/Contents 3 0 R/Resources<</Font<</F 4 0 R>>>>>>' % high
    objects = [b'<</Type/Catalog/Pages 2 0 R>>', b'<</Type/Pages/Kids[%s]/Count %d>>' % (b''.join(b'%d 0 R ' % (5 + k) for k in range(pages)), pages), b'<</Length %d/Filter/FlateDecode>>stream\n%s\nendstream' % (len(packed), packed), b'<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'] + [page] * pages
    data, places = b'%PDF-1.5\n', []
    for n, one in enumerate(objects, 1): places.append(len(data)); data += b'%d 0 obj\n%s\nendobj\n' % (n, one)
    end = len(data); data += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objects) + 1) + b''.join(b'%010d 00000 n \n' % k for k in places) + b'trailer<</Size %d/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF' % (len(objects) + 1, end)
    open(at(name), 'wb').write(data)


pdf('a line of nothing but marks.pdf', b'BT /F 1 Tf 10 780 Td (%s) Tj ET' % (b'#' * 1600), 30)
pdf('sixty thousand lines on a page.pdf', b'BT /F 1 Tf 1 TL 10 60020 Td ' + b'(ab ab ab ab ab ab ab) Tj T* ' * 60000 + b'ET', high=60040)
pack('no Office file.docx', {'x': 'y'})
for name, data in (('not a zip.xlsx', b'PK\x03\x04' + b'\0' * 500), ('empty.docx', b''), ('no PDF.pdf', b'%PDF-1.7\n' + b'1 0 obj << /Type /Catalog /Pages 1 0 R >> endobj\n' * 200)):
    open(at(name), 'wb').write(data)
bad = 0


def check(title, ok, said=''):
    global bad
    bad += not ok
    print('ok  ' if ok else 'FAIL', title, said)


def run(python, *args, text=None, cwd=None):
    """(answer, seconds, most MB); stopped at 25 s, as the panel does, and at 3 GB."""
    began, most = time.time(), 0
    p = subprocess.Popen([python, '-IS', '-B', cli, *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True, cwd=cwd or work)
    got = {}
    thread = threading.Thread(target=lambda: got.update(zip(('out', 'err'), p.communicate(text and text.encode())))); thread.start()
    while thread.is_alive():
        rss = subprocess.run(['/bin/ps', '-o', 'rss=', '-p', str(p.pid)], capture_output=True, text=True).stdout.split()
        most = max(most, int(rss[0]) // 1024 if rss else 0)
        if time.time() - began > 25 or most > 3000:
            os.killpg(p.pid, signal.SIGKILL)
        thread.join(0.1)
    try:
        return json.loads(got['out']), time.time() - began, most
    except ValueError:
        return {'stopped': got['err'].decode('utf-8', 'replace')[-200:]}, time.time() - began, most


pythons = sys.argv[1:] or ['python3']
files = sorted(os.listdir(work))
jobs = [(python, 'load', at(name)) for python in pythons for name in files] + [(python, 'search', at('as large as passes.xlsx'), 'zzqq') for python in pythons]
with concurrent.futures.ThreadPoolExecutor(4) as pool:
    for job, (said, took, most) in zip(jobs, pool.map(lambda job: run(*job), jobs)):
        wide = max([b['cell'][2] for b in said.get('blocks') or [] if b.get('cell')] or [0])
        odd = re.search('[\u202a-\u202e\u2066-\u2069\u200b\U000e0000-\U000e007f]', json.dumps(said, ensure_ascii=False))
        check('%s %s, %s' % (job[1], os.path.basename(job[2]), job[0]), 'stopped' not in said and took < 23 and most < 1500 and wide < 100 and not odd,
              '%.1fs %d MB  %s' % (took, most, said.get('stopped') or said.get('error') or 'read'))

# ---- an earlier version made to be slow to compare, or to say more than fits
word('many paragraphs.docx', ''.join(para % ('line %d of many' % k) for k in range(20000)))
word('one long paragraph.docx', para % ('ab cd ' * 150000))
long = [('its paragraphs back to front', 'many paragraphs.docx', ['line %d of many' % k for k in range(20000)][::-1]), ('nothing in common', 'many paragraphs.docx', ['x%d y%d' % (k, k) for k in range(20000)]),
        ('characters that move the cursor', 'a very wide table.docx', ['gone \u202e away\x1b[2J']), ('the same words out of step', 'one long paragraph.docx', ['cd cd ab ' * 100000]), ('a million empty paragraphs', 'many paragraphs.docx', [''] * 1_000_000)]
jobs = [(python, title, name, was) for python in pythons for title, name, was in long]
with concurrent.futures.ThreadPoolExecutor(4) as pool:
    for (python, title, name, _), (said, took, most) in zip(jobs, pool.map(lambda job: run(job[0], 'load', at(job[2]), '--was', '1', text=json.dumps({'texts': job[3]})), jobs)):
        size = len(json.dumps(said.get('blocks')))
        odd = re.search('[\x00-\x1f\u202a-\u202e]', ''.join(t for b in said.get('blocks', []) for _, t in b.get('diff', [])))
        check('an earlier version: %s, %s' % (title, python), not odd and said.get('changes') and took < 15 and most < 1500 and (size < 400_000 or 'long paragraph' in name), '%.1fs %d MB, %d characters' % (took, most, size))
word('one very long section.docx', para % ('ab cd ' * 232000))
for python in pythons:
    for name in ('one very long section.docx', 'many paragraphs.docx', 'a very wide table.docx'):
        said, _, _ = run(python, 'load', at(name), '--tell', '1')
        sent = len(json.dumps(said))
        check('a file and its words fit one answer: %s, %s' % (name, python), said.get('blocks') and sent < 4_194_304 and ('words' in said) == ('section' not in name), '%d characters' % sent)
    named = 'cd "%s"; cd /net/elsewhere; cd /; cd net/elsewhere; cat "characters that move the cursor.docx" "very deep.docx" "huge when unpacked.docx" "a very wide table.docx" /net/x/y.docx' % work
    said, took, _ = run(python, 'texts', text=json.dumps({'text': named}), cwd='/')
    # Those that cannot be read are passed over, no other computer is asked, and nothing is kept that could move the cursor.
    kept = [os.path.basename(f['path']) for f in said.get('files', [])]
    check('words are kept of files a command names, %s' % python, sorted(kept) == ['a very wide table.docx', 'characters that move the cursor.docx'] and took < 20
          and not re.search('[\u202a-\u202e\u2066-\u2069\u200b\U000e0000-\U000e007f]', json.dumps(said, ensure_ascii=False)), '%.1fs %s' % (took, kept))

# ---- names that are not what they say, in the folder Claude Code is open in
folder = at('project'); os.makedirs(folder); inside = lambda name: os.path.join(folder, name)
open(inside('payload.command'), 'w').write('#!/bin/sh\n'); os.chmod(inside('payload.command'), 0o755)
shutil.copy(at('a very wide table.docx'), inside('honest.docx'))
os.symlink('payload.command', inside('link.pdf')); os.symlink('/System/Applications/Calculator.app', inside('app.pptx')); os.symlink('honest.docx', inside('good link.docx'))
os.symlink('loop.pdf', inside('loop.pdf')); os.mkfifo(inside('pipe.xlsx')); os.makedirs(inside('folder.docx'))
shutil.copy(inside('honest.docx'), inside('two\nlines.docx')); shutil.copy(inside('honest.docx'), inside('esc\x1b[2J.docx')); shutil.copy(inside('honest.docx'), inside('turned \u202excod.docx'))
listed = [f for f in run('python3', 'recent', 'all', '100000', cwd=folder)[0]['files'] if f['path'].startswith(folder)]
check('a list has the real files alone', sorted(os.path.basename(f['path']) for f in listed) == ['honest.docx', 'turned \u202excod.docx'], [f['name'] for f in listed])
check('and shows no name that turns itself round', 'turned xcod.docx' in [f['name'] for f in listed])
for name in ('link.pdf', 'app.pptx', 'loop.pdf', 'pipe.xlsx', 'folder.docx', 'two\nlines.docx', 'esc\x1b[2J.docx', 'payload.command'):
    for command in ('open', 'load', 'find all'):  # `open` refuses before anything could start
        said, took, _ = run('python3', *command.split(), inside(name))
        check('%s %r is refused' % (command, name), bool(said.get('error')) and '\x1b' not in said['error'] and took < 5, said.get('error', said))
said = run('python3', 'find', 'all', inside('good link.docx'))[0]
check('a link to a document leads to it by its own name', [f['path'] for f in said.get('files', [])] == [inside('honest.docx')])
said, took, _ = run('python3', 'paths', text=json.dumps({'text': 'See %s and /net/example.invalid/a.pdf, /home/x/b.pdf, //net/y/c.pdf and %s' % (inside('link.pdf'), inside('honest.docx'))}))
check('of the names in an answer, only the document counts', [f['name'] for f in said['files']] == ['honest.docx'] and took < 2)
said, took, _ = run('python3', 'paths', text=json.dumps({'text': '~/' * 9000 + ' a.pdf\n' + '`a.pdf' * 3000}))
check('an answer made to be slow to look through', 'files' in said and took < 23, '%.1fs' % took)

# ---- a file that says which program opens it, and a reading that is ended
for name in ('honest.docx', 'marked.docx'): shutil.copy(at('a very wide table.docx'), inside(name))
mark = plistlib.dumps({'version': 0, 'path': '/System/Applications/Utilities/Terminal.app', 'bundleidentifier': 'com.apple.Terminal'}, fmt=plistlib.FMT_BINARY)
subprocess.run(['/usr/bin/xattr', '-wx', 'com.apple.LaunchServices.OpenWith', mark.hex(), inside('marked.docx')], check=True)
for name in ('link.pdf', 'app.pptx', 'payload.command', 'marked.docx'):
    said = run('python3', 'open', inside(name))[0]
    check('nothing opens %s' % name, bool(said.get('error')) and open(opened).read() == '', said.get('error', said))
said = run('python3', 'open', inside('good link.docx'))[0]
check('and an honest file opens, by its own path', not said.get('error') and open(opened).read().split('\n')[0].endswith(inside('honest.docx')), said)
p = subprocess.Popen(['python3', '-IS', '-B', cli, 'load', at('sixty thousand lines on a page.pdf')], stdout=subprocess.DEVNULL)
helper = ''
for _ in range(100):
    time.sleep(0.05); helper = helper or subprocess.run(['/usr/bin/pgrep', '-P', str(p.pid)], capture_output=True, text=True).stdout.strip()
    if helper: break
p.terminate(); p.wait(); time.sleep(0.5)
check('a reading that is ended takes its helper with it', bool(helper) and subprocess.run(['/bin/ps', '-p', helper.split()[0]], capture_output=True).returncode == 1, 'helper %s' % (helper or 'never seen'))

# ---- the lock
LOCK = '''
import ctypes, importlib.util, os, socket, subprocess, sys, time
spec = importlib.util.spec_from_file_location('peek', sys.argv[1]); peek = importlib.util.module_from_spec(spec); spec.loader.exec_module(peek)
print('locked', peek.shut_in())
def tried(name, fn):
    try: fn(); print(name, 'WENT THROUGH')
    except OSError: print(name, 'stopped')
tried('writing', lambda: open(sys.argv[2], 'w'))
tried('the network', lambda: socket.create_connection(('127.0.0.1', int(sys.argv[3])), 2))
tried('another program', lambda: subprocess.run(['/bin/ls']))
tried('writing by a program it may start', lambda: subprocess.run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', '$.NSString.stringWithString("x").writeToFileAtomically("%s", true)' % sys.argv[2]], check=True, capture_output=True) and open(sys.argv[2]))
js = 'ObjC.import("AppKit"); function run(a) { return String($.NSWorkspace.sharedWorkspace.openURL($.NSURL.fileURLWithPath(a[0]))) }'
subprocess.run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', js, sys.argv[4]], capture_output=True)
time.sleep(1.5)
print('an app', 'WENT THROUGH' if os.path.exists(sys.argv[4] + '/ran') else 'stopped')
asks = ctypes.CDLL('/usr/lib/libsandbox.1.dylib').sandbox_check
for name in (b'lsopen', b'appleevent-send', b'network-outbound', b'file-write-data', b'job-creation'):
    print(name.decode(), 'stopped' if asks(os.getpid(), name, 0) else 'WENT THROUGH')
'''
# An app that does no more than leave a note that it ran.
tiny = at('Tiny.app'); os.makedirs(tiny + '/Contents/MacOS')
plistlib.dump({'CFBundleExecutable': 'tiny', 'CFBundleIdentifier': 'test.peek.tiny', 'CFBundlePackageType': 'APPL', 'LSUIElement': True}, open(tiny + '/Contents/Info.plist', 'wb'))
open(tiny + '/Contents/MacOS/tiny', 'w').write('#!/bin/sh\ntouch "%s/ran"\n' % tiny); os.chmod(tiny + '/Contents/MacOS/tiny', 0o755)
import socket
door = socket.create_server(('127.0.0.1', 0))
for python in pythons:
    out = subprocess.run([python, '-IS', '-B', '-c', LOCK, cli, at('written'), str(door.getsockname()[1]), tiny], capture_output=True, text=True, timeout=30)
    check('the lock, %s' % python, 'locked True' in out.stdout and out.stdout.count('stopped') == 10 and 'WENT' not in out.stdout and not os.path.exists(at('written')), ', '.join(out.stdout.split('\n')[:-1]) + out.stderr[-200:])
shutil.rmtree(work); shutil.rmtree(mine)
print('%d failed' % bad if bad else 'all held')
sys.exit(bad > 0)
