# docpeek

My Claude makes me way too many files, and opening them all on my laptop takes up way too much memory and time. So I built this quick tool for myself, to view the documents inside my terminal. Now I'm open sourcing it for everyone.

docpeek shows Word, PDF, Excel and PowerPoint files in a panel beside your Claude Code chat, and marks what Claude changed in your Word files.

![Claude edits a draft, and one click opens it beside the chat at the first of three changes, with new words highlighted and old ones crossed out. A word is found in it, and then a spreadsheet is opened from the list of files.](docs/demo.gif)

When Claude tells you the name of a file it made, click the name and the page opens next to the conversation, with its headings and comments. You don't have to start Word to read a draft.

You don't have to hunt for what is different after an edit either. Click the Word file again and it opens at the first change. New words are highlighted, the old ones are crossed out next to them, and `n` goes to the next.

You can also search inside a file, jump to a page, and go back to where you were. If you can't remember what a file is called, describe it. `/peek my newest essay` works.

It runs on a Mac. It only reads files and never changes them.

## Install

You need a Mac, a recent Claude Code (docpeek was made and tested on 2.1.358), and Python 3.9 or later. The Python in Apple's command line tools will do; if you don't have those, `xcode-select --install` gets them. PDFs are read by macOS itself.

At the prompt of a Claude Code session in your terminal:

```
/plugin install docpeek --marketplace rickyhuanghx/docpeek
```

Answer `y` to add the marketplace, then press Enter to install it for all your sessions. From a shell, the same is:

```
claude plugin install docpeek --marketplace rickyhuanghx/docpeek
```

In the desktop app, click + next to the prompt box, then Plugins, then Add marketplace. Give it `rickyhuanghx/docpeek` and choose Add plugin.

Then type `/peek`. To take it out again, use `/plugin uninstall docpeek`.

A mod runs with your own permissions, like any program you install. This one is small enough to read first: the panel is in `hooks/` and the file readers are in `tools/`.

## Use it

| Type | What opens |
| --- | --- |
| `/peek` | your files, with a search field ready to type in |
| `/peek budget` | the newest file with "budget" in its name, or a list of files that say it if none is called that |
| `/peek the paper you just showed me` | the file named in the chat, or a list if several fit |
| `/peek my newest essay` | a few files Claude suggests, when no file has those words |
| `/peek ~/reports/plan.pdf` | that file |
| `/peek files` | the same list without the field, so the keys work at once |
| `/peek timer 10` | sets how many idle minutes pass before it closes (`off` to keep it open) |
| `/peek offers off` | stops the line above the prompt |
| `/peek suggestions off` | never sends Claude a list of file names |
| `/peek changes off` | stops marking what changed, and forgets the earlier versions |

When Claude names a file in an answer, and the file exists, a line above the prompt offers it. You can look at it from there or open it in its app.

## Choosing a file

`/peek` opens a list with the search field already open. Files the chat has named come first, then the last file you opened, then your recent ones. Type part of a name and the list follows, or press the down arrow to go into the list and Enter to open a file. It opens where you left off. Escape closes the panel if you haven't typed anything.

## What a page looks like

Word files and PDFs are drawn as pages: white paper on a grey desk with margins, black headings, and lines in the middle or at the right where the file puts them. A comment shows as a yellow tag until you press `c`. A PDF has a page for each of its own, with the page number above it. A Word file doesn't reliably say where its pages end, so all that is loaded of it is one long page. The colours come from your Claude Code theme, so in a dark window the paper is dark too.

The letters are your terminal's: it has one font in one size. Press `v` for the exact look. Sheets and slides have no paper.

## Keys

The panel shows the keys that apply to the file in view.

| Key | What it does |
| --- | --- |
| `o` | open in its app (Preview, Excel, PowerPoint, Word, or whatever you have set) |
| `v` | Quick Look, for the exact look of the page |
| `r` | show in Finder |
| `y` | copy the path |
| `j` `k` | next and previous page, slide, section or sheet |
| Space, arrows, wheel | scroll |
| `/` | find |
| `n` `p` `a` `e` | next match, previous match, all matches, end the search |
| `n` `p` `d` | in a file that changed: next change, previous change, hide or show the marks |
| `b` `w` | back to where you jumped from, forward again |
| Escape | one step back; closes the panel when there is none left |
| `g` | go to a page, slide or row |
| `h` | contents, slides or sheets |
| `c` | speaker notes or comments |
| `f` | recent files |
| `s` | in a list of files, ask Claude which ones you may mean |
| `m` | bigger or smaller |
| `x` | close |

## What changed

Ask Claude to edit a Word file, and the line above the prompt says how many changes there are: `Peek at Draft.docx, 3 changes`. A paragraph counts as one change, however many words in it are new. Open the file and you are at the first. The change you are at is in full colour and the others are paler. `d` hides the marks, so that you can read the page as it now is, and brings them back. A file that is already open in the panel shows the marks within a few seconds of being saved.

You see what the last round changed, where a round is one prompt and everything Claude did about it. What you type in Word yourself between two prompts is kept apart from what Claude changes next.

To know what changed, docpeek has to have read the file before the edit. It does that when you or Claude first name the file, in a prompt, an answer or a command, or when you open it in the panel. If a script edits a file that nothing has named, there is nothing to compare with and no marks appear. The same goes for a file that is new, and for one longer than a few hundred thousand words.

Only words are compared. A new font, a new comment or a moved picture doesn't count, and a paragraph that was moved shows as taken out in one place and new in the other. Excel, PowerPoint and PDF files are read again when they change, but not marked.

## Finding things

Press `/` in a file and type. The matches appear as a list while you type, each with its page and the words around it. Enter goes to the first one from where you are. To pick another, press the down arrow and then Enter. In a sheet the search covers every sheet that isn't hidden, including the column headings, so you can use it to find a column.

The field in the list of files (press `/` if it isn't open) looks for a file. The list follows what you type, by name. The words can also be split between the file's name and its folder's. Enter then looks inside files too, which takes a few seconds. A file found that way opens at the first match. This part uses Spotlight, so it only finds what Spotlight has indexed.

## Files from the chat

docpeek knows which files the conversation has named. "The paper you just showed me", "that one" or "the spreadsheet you sent" opens the last one named that fits. If the last message named several that fit, you get a list to choose from, and if none fits, Claude is asked as well. `b` leads to the other files from the chat. Working this out happens on your Mac: the messages are looked through for file names and go nowhere.

"That" and "it" only count when nothing else is said, so `/peek the essay that won` is still a description.

## Describing a file

If no file has your words in its name or its text, docpeek asks Claude which files you may mean and lists up to five, each with a short reason. Nothing opens until you choose one. If the words did match but the right file isn't there, press `s` to ask anyway.

To do this it sends a small Claude model your words and a list of up to 220 files: their names, folders and dates, and whether the chat has named them, but nothing the files or the chat say. It uses your own Claude Code account, once each time it asks. The list holds files with one of your words in the name, folder or text, and then the newest from each folder. An old file whose name and text have nothing to do with your description won't be on it. If you type a path, or a name with its ending such as `notes.pdf`, nothing is sent unless you press `s`. `/peek suggestions off` stops it altogether.

## Going back

`b` returns to the place you left when you jumped: to a page, a heading, a search match, a row or another file. The key's label says where it leads. Turning pages doesn't count as a jump, so `b` never walks you back one page at a time.

## Sheets and your place

In a sheet, the left and right arrows move through the columns while the first one stays in view. `]` and `[` fetch more rows. In a wide sheet it can be easier to press Enter, which shows one row as a list.

The panel remembers your place in each file, and reads a file again when it changes on disk.

## Safety and privacy

A document can be made to do harm, so docpeek treats every file as if it had been.

- The part that reads files gives up most of its rights before it opens one. From then on macOS won't let it write files, use the network or the clipboard, or start or control an app. It can run two programs, `osascript` for PDFs and `mdfind` for searching, and they are held to the same limits.
- docpeek doesn't trust a file's name. `report.pdf` can be a link to a script, and a Mac asked to open it would run the script. It follows the link and shows or opens only what turns out to be a document. It also won't open a file that carries its own setting for which app opens it, since that setting can name Terminal. Names with control characters in them are left alone.
- Size, time and memory have limits. A small file that unpacks into gigabytes is refused, and docpeek gives up on a file after about 20 seconds.
- Macros never run in docpeek. If you press `o`, the file is in the hands of its own app, with that app's protections.

The only things docpeek sends anywhere are the words you typed and the list of file names described under "Describing a file". They go to Claude through your own account. docpeek has no server and collects nothing. It keeps your settings, and the paths of the last 100 files you opened with your place in each, in one file under `~/.claude/plugins/store/`. While a file is open in the panel, its text is in Claude Code's memory, where another mod you have installed could read it.

To show what changed, docpeek looks at your prompts and at the commands Claude wants to run, only for the names of Word files, and reads the files they name. That happens before Claude Code asks whether a command may run. It keeps the words of up to 12 of them in its own memory. They are never written to disk or sent anywhere, and they are gone when you close Claude Code. `/peek changes off` stops this and forgets what was kept.

Some risk is left. Apple's PDFKit reads the PDFs and Python's XML parser reads the Office files, so keep macOS and Python up to date. To report a problem, see [SECURITY.md](SECURITY.md).

## What it does not do

- It runs on macOS only, because it uses PDFKit, Quick Look and Finder.
- It shows words and figures, not pictures or charts. A scanned PDF has no text to show, and the panel says so. Press `v` to see the page itself.
- Complicated page layouts come out as plain paragraphs, so a table in a PDF can lose its columns.
- Fonts, sizes, colours, line spacing and first-line indents are left out.
- Formulas are not worked out. You see the result saved in the file, or the formula where no result was saved.
- Old formats (`.doc`, `.xls`, `.ppt`) and files with a password are not read.

## Working on it

```
bash tests/run.sh                 # every live test, each in its own real terminal, on made-up files
bash tests/run.sh pdf sheet       # some of them
AT_ONCE=3 bash tests/run.sh       # fewer at a time, for a busy Mac: keys get lost there, and tests that pass alone can fail
claude plugin test .              # the line above the prompt, files from the chat, Claude's suggestions, how a match is placed, the pages, and the changes
python3 tests/changed.py          # what counts as a change between two versions
python3 tests/named.py            # how files are recognised in an answer
python3 tests/found.py DIR        # what a search and the readers return, on the files tests/fixtures.py made in DIR
python3 tests/hostile.py          # files made to do harm, disguised links, and the lock on the reader
python3 tests/smoke.py 100        # reads a sample of 100 files of each kind on this Mac, and reports any it cannot read
```

Claude Code writes the types that `tsconfig.json` points to when it loads the mod from this folder, for example with `claude --plugin-dir .`.

`tests/run.sh` needs [uv](https://docs.astral.sh/uv/) and a signed-in Claude Code. It never starts an app: `tests/copy.sh` makes a copy of the mod with a stand-in that records what would have been opened. The `at-once-changed`, `chat`, `changed`, `suggest` and `missing` tests ask the real model. `tests/cross.py xlsx 50` compares the readers with openpyxl, python-pptx and python-docx on your own files.

`WINDOW=dark` before `tests/shots.sh` takes its pictures in a dark window. The panel remembers your place by counting rows, so any row drawn on a page has to be counted in `arrange` too, the crossed-out ones included.

Claude changes a Word file with a command or a script, never with its Edit tool, so `keepNamed` reads the words of a file as soon as a prompt or a command names it. The command waits for that, half a second at most. If the file is saved while it is being read, that reading is thrown away.

Three things about the engine are easy to trip over. A key waits 50 ms for its hook and then does its default, so `ui.key` decides from memory and never reads state first. The focus is kept by counting buttons from the top, so text fields stand above every button, and `moveTo` gives the focus again once a new screen is drawn. And a letter typed before a field is drawn would press the button it is the hotkey of, so `early` holds such letters and puts them in the field. A new button with a hotkey needs a line in `HOTKEYS`.

`tools/peek.py` holds the readers and also works by itself: `python3 tools/peek.py load FILE` prints what the panel shows, as JSON.
