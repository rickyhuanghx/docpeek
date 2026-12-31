"""named.py : the ways an answer can name a file, each looked up by `peek.py paths`."""
import json, os, subprocess, sys, tempfile
cli = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'peek.py')
work = os.path.realpath(tempfile.mkdtemp()); os.makedirs(os.path.join(work, 'my files'))
for name in ('a.pdf', 'two words.xlsx', 'words.xlsx', 'my files/late tide (2).docx', 'my files/deck (1).pptx', '\u6e2f\u53e3.docx'):
    open(os.path.join(work, name), 'w').close()
at = lambda name: os.path.join(work, name)
CASES = [
    ('plain path', 'Saved to %s.' % at('a.pdf'), ['a.pdf']),
    ('in backticks', 'Saved to `%s`, as asked.' % at('two words.xlsx'), ['two words.xlsx']),
    ('bare, with a space', 'The sheet is at %s' % at('two words.xlsx'), ['two words.xlsx']),
    ('brackets and a space', 'Open "%s" next.' % at('my files/deck (1).pptx'), ['my files/deck (1).pptx']),
    ('relative to the folder', 'I wrote a.pdf for you.', ['a.pdf']),
    ('a link', 'See [the sheet](%s).' % at('two words.xlsx').replace(' ', '%20'), ['two words.xlsx']),
    ('Chinese name', '\u6587\u4ef6\u5728 `%s`\u3002' % at('\u6e2f\u53e3.docx'), ['\u6e2f\u53e3.docx']),
    ('two, last named first', 'From %s\nto `%s`' % (at('a.pdf'), at('two words.xlsx')), ['two words.xlsx', 'a.pdf']),
    ('named twice', '`%s` and `%s`' % (at('a.pdf'), at('a.pdf')), ['a.pdf']),
    ('spaces and nothing around it', 'my files/late tide (2).docx', ['my files/late tide (2).docx']),
    ('the same in a sentence', 'It is my files/late tide (2).docx.', ['my files/late tide (2).docx']),
    ('the same in bold', 'The draft: **my files/late tide (2).docx**', ['my files/late tide (2).docx']),
    ('two of them, last named first', 'I read my files/late tide (2).docx and my files/deck (1).pptx', ['my files/deck (1).pptx', 'my files/late tide (2).docx']),
    ('a longer name ends the same', 'Look at two words.xlsx', ['two words.xlsx']),
    ('not there', 'I will write %s later.' % at('gone.pdf'), []),
    ('another kind', 'See %s' % at('notes.md'), []),
]
bad = 0
for title, text, want in CASES:
    ran = subprocess.run([sys.executable, '-IS', '-B', cli, 'paths'], input=json.dumps({'text': text}), capture_output=True, text=True, cwd=work)
    got = [os.path.relpath(f['path'], work) for f in json.loads(ran.stdout)['files']] if ran.returncode == 0 else ran.stderr[-200:]
    ok = got == want; bad += not ok
    print('ok  ' if ok else 'FAIL', title, '' if ok else '%r, not %r' % (got, want))
# A chat: the last named first, and how many messages that named files ago.
ran = subprocess.run([sys.executable, '-IS', '-B', cli, 'chat'], input=json.dumps({'texts': ['See %s and %s' % (at('a.pdf'), at('two words.xlsx').replace(' ', '\\ ')), 'Not %s' % at('gone.pdf'), 'Now %s' % at('a.pdf')]}), capture_output=True, text=True, cwd=work)
got = [(f['name'], f['turn'], bool(f['day'])) for f in json.loads(ran.stdout)['files']] if ran.returncode == 0 else ran.stderr[-300:]
ok = got == [('a.pdf', 0, True), ('two words.xlsx', 1, True)]; bad += not ok
print('ok   a chat' if ok else 'FAIL a chat %r' % (got,))
sys.exit(bad > 0)
