# Security

## Reporting a problem

Please don't open a public issue for a security problem. On this repository's Security tab, choose "Report a vulnerability"; only the maintainer sees it. Say what a file or a name has to look like, and what then happens. A made-up file that shows it helps a lot. Please don't send real documents.

Fixes go into the newest version only.

## What counts

docpeek opens files that other people made, so these are the cases that matter most:

- a document, or a file or folder name, that makes docpeek run something, open something that isn't a document, write to the disk or use the network
- a file that hangs Claude Code or takes up the Mac's memory in spite of the limits
- text from a file or a name that moves the cursor, or passes for something the panel itself says
- anything sent to Claude beyond what the README lists

## What is in place

`tools/peek.py` reads files in a separate process, started with Python's isolated mode. Before it opens anything it locks itself with the macOS sandbox (`shut_in`). After that it can't write files, use the network or the clipboard, start or control an app, or run any program but `osascript` and `mdfind`, which are held to the same limits. If macOS refuses the lock, for instance because Claude Code already runs inside one, reading goes on without it. The other measures don't depend on it.

`document()` decides whether a path may be shown or opened, by what it leads to rather than what it is called. `tools/readers/common.py` holds the limits on size, time, memory and the numbers a file may give. Parts of an Office file that declare a document type are refused, which rules out entity attacks.

To tell what changed in a Word file, docpeek hooks every tool call. It looks for names of Word files in what the tool was given, reads those files, and passes the call on as it was. It never changes or refuses a call. One that names a Word file waits up to half a second while the file is read. Claude Code asks for your permission after that, so a file is read, in the locked process and for docpeek alone, even if you then refuse the command. The words it keeps to compare with stay in the mod's own memory, up to 12 files and about 8 million characters, until Claude Code closes or `/peek changes off` is typed. Comparing two versions has a limit on its work, so a file made to be slow to compare is shown as replaced.

The panel never puts text from a file into a command line that a shell reads. Of what Claude answers when it is asked which file you mean, only numbers on the list it was given count, and nothing opens until you choose.

`python3 tests/hostile.py python3 /usr/bin/python3` tries all this out on made-up files.

## What it can't prevent

A file could still be made to use a flaw in PDFKit or in Python's XML parser. The lock limits what it could do then, but the reader can read whatever you can read. Pressing `o` or `v` hands the file to its app or to Quick Look, and the lock doesn't cover those.
