"""edit.py FILE HOW : what stands in for Claude in the live tests. It changes the made-up Harbour notes the way a script of Claude's would."""
import sys, docx
path, how = sys.argv[1:]; d = docx.Document(path); say = lambda words: next(p for p in d.paragraphs if p.text.startswith(words))
if how == 'first':
    p = say('Alpha paragraph 3'); p.runs[0].text = p.runs[0].text.replace('Alpha paragraph 3.', 'Alpha paragraph three, rewritten.')
    p = say('Beta paragraph 2'); p._p.getparent().remove(p._p)
    say('Delta paragraph 0').insert_paragraph_before('Freshly written line.')
    d.tables[0].cell(1, 1).text = 'cell one one'
if how == 'second':
    say('Gamma paragraph 4').insert_paragraph_before('A later line.')
d.save(path)
