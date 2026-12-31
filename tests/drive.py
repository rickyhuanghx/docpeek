"""Drive a real Claude Code terminal, one step a line: begin, text, key, fast, ensure, paste, wheel, click, wait, must, never, gone, opener, snap, shot, same, copy, lag, sh."""
import os,pty,sys,time,select,re,fcntl,termios,struct,signal,pyte
cols,rows,log=int(sys.argv[1]),int(sys.argv[2]),open(sys.argv[3],'w')
env={k:v for k,v in os.environ.items() if not k.startswith(('CLAUDE','TERM_SESSION'))}
DARK=os.environ.get('WINDOW')=='dark'  # a white window otherwise
env.update(TERM='xterm-256color',TERM_PROGRAM='Apple_Terminal')
pid,fd=pty.fork()
if pid==0:
    os.chdir(os.environ['RUN_IN']); os.execvpe('claude',['claude',*(['--plugin-dir',os.environ['MOD']] if os.environ.get('MOD') else []),*os.environ.get('EXTRA','').split()],env)
fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',rows,cols,0,0)); os.kill(pid,signal.SIGWINCH)
scr=pyte.Screen(cols,rows); st=pyte.ByteStream(scr)
def pump(sec,until=None):
    end=time.time()+sec
    while time.time()<end:
        r,_,_=select.select([fd],[],[],0.05)
        if r:
            try: d=os.read(fd,65536)
            except OSError: return False
            if b'\x1b[6n' in d: os.write(fd,b'\x1b[1;1R')
            if b'\x1b]11;?' in d: os.write(fd,b'\x1b]11;rgb:%s\x1b\\'%(b'1e1e/1e1e/1e1e' if DARK else b'ffff/ffff/ffff'))
            if b'\x1b[c' in d: os.write(fd,b'\x1b[?62;22c')
            try: st.feed(re.sub(rb'\x1b\[[<>=?][0-9;]*[umq]',b'',d))
            except Exception as e: log.write('feed '+repr(e)+'\n')
        elif until and re.search(until,'\n'.join(scr.display)): return True
    return bool(until and re.search(until,'\n'.join(scr.display)))
K=dict(enter=b'\r',space=b' ',esc=b'\x1b',up=b'\x1b[A',left=b'\x1b[D',right=b'\x1b[C',down=b'\x1b[B',tab=b'\t',end=b'\x1b[F',home=b'\x1b[H',pgdn=b'\x1b[6~',ctrlx=b'\x18',ctrlc=b'\x03',ctrle=b'\x05',bksp=b'\x7f')
def shot(path):
    """The screen as a picture, in the font of the Terminal."""
    from PIL import Image,ImageDraw,ImageFont
    size=22; f=ImageFont.truetype('/System/Library/Fonts/SFNSMono.ttf',size); g=ImageFont.truetype('/System/Library/Fonts/Menlo.ttc',size)
    cw=round(f.getlength('M')); ch=round(size*1.2); x0=int(os.environ.get('SHOT_FROM','0'))
    ink,paper=('#f0f0f0','#1e1e1e') if DARK else ('#000000','#ffffff'); im=Image.new('RGB',((cols-x0)*cw,rows*ch),paper); dr=ImageDraw.Draw(im)
    named=dict(black='#000000',red='#990000',green='#00a600',brown='#999900',blue='#0000b2',magenta='#b200b2',cyan='#00a6b2',white='#bfbfbf')
    col=lambda c,d: d if c=='default' else named.get(c.replace('bright',''),'#666666') if not re.fullmatch('[0-9a-f]{6}',c) else '#'+c
    for y in range(rows):
        for x in range(x0,cols):
            c=scr.buffer[y][x]; fg,bg=col(c.fg,ink),col(c.bg,paper)
            if c.reverse: fg,bg=bg,fg
            X=(x-x0)*cw
            if bg!=paper: dr.rectangle((X,y*ch,X+cw-1,y*ch+ch-1),fill=bg)
            if c.data.strip():
                use=g if ord(c.data[0])>0x2000 and c.data not in '\u2018\u2019\u201c\u201d\u2013\u2014\u2026' else f
                dr.text((X,y*ch),c.data,font=use,fill=fg,stroke_width=1 if c.bold else 0,stroke_fill=fg)
            if c.underscore: dr.line((X,y*ch+ch-3,X+cw,y*ch+ch-3),fill=fg)
            if c.strikethrough: dr.line((X,y*ch+ch//2+1,X+cw,y*ch+ch//2+1),fill=fg,width=2)
    im.save(path)
t0=time.time(); typed=''
try:
    for line in sys.stdin:
        op,_,arg=line.rstrip('\n').partition(' ')
        if op=='key':
            for k in arg.split(): os.write(fd,K.get(k,k.encode())); pump(0.35)
            # While it starts, Claude Code can swallow the Enter that sends the command: press it again then.
            waits=lambda: any(l.replace('\xa0',' ').startswith('\u276f '+typed[:40]) for l in scr.display[-8:])
            for _ in range(4):
                if arg!='enter' or not typed or pump(1.2,'Peek opened') or not waits(): break
                log.write('Enter pressed again: the first was swallowed at the prompt\n'); os.write(fd,b'\r'); pump(0.35)
            typed=''
        elif op=='text': os.write(fd,arg.encode()); pump(0.5); typed=arg if arg.startswith('/peek') or len(arg)>40 else ''
        elif op=='wait':
            sec,_,pat=arg.partition(' '); ok=pump(float(sec),pat or None); log.write(f'[{time.time()-t0:.1f}s] wait {pat!r}: {ok}\n')
        elif op=='must':
            sec,_,pat=arg.partition(' '); ok=pump(float(sec),pat); log.write(f'[{time.time()-t0:.1f}s] must {pat!r}: {ok}\n')
            if not ok: log.write('STOPPED HERE\n'+'\n'.join(l.rstrip() for l in scr.display)+'\n'); break
        elif op=='fast':  # GAP KEYS: keys with only GAP seconds between them
            gap,_,ks=arg.partition(' ')
            for k in ks.split(): os.write(fd,K.get(k,k.encode())); pump(float(gap))
        elif op=='opener':  # SECONDS PATTERN: what the stand-in for `open` was asked to do
            sec,_,pat=arg.partition(' '); end=time.time()+float(sec); said=lambda: open(os.environ['MOD']+'/opened.txt').read()
            while not re.search(pat,said()) and time.time()<end: pump(0.1)
            log.write(f'[{time.time()-t0:.1f}s] must open {pat!r}: {bool(re.search(pat,said()))}\n')
        elif op=='click':
            hit=[(y,l.index(arg)) for y,l in enumerate(scr.display) if arg in l]; log.write(f'click {arg!r} at {hit[:1]}\n')
            if hit:
                y,x=hit[0]
                for c in 'Mm': os.write(fd,f'\x1b[<0;{x+3};{y+1}{c}'.encode()); pump(0.15)
            pump(0.5)
        elif op=='ensure':  # KEY PATTERN: presses the key only where the pattern is not showing
            k,_,pat=arg.partition(' ')
            if not pump(0.6,pat): os.write(fd,K.get(k,k.encode())); pump(0.6)
        elif op=='wheel':
            for _ in range(int(arg)): os.write(fd,f'\x1b[<65;{cols-20};{rows//2}M'.encode()); pump(0.5)
        elif op=='paste': os.write(fd,b'\x1b[200~'+arg.replace('\\n','\r').encode()+b'\x1b[201~'); pump(0.7)
        elif op=='shot': pump(0.4); shot(arg)
        elif op=='same':
            a,b=arg.split('|'); log.write(f'files identical: {open(a,"rb").read()==open(b,"rb").read()}\n')
        elif op=='begin':
            # The folder is an empty one the test made, so the trust question has a safe answer.
            pump(12,r'Yes, I trust|shortcuts|Try "|/effort'); pump(0.7)
            if 'Yes, I trust' in '\n'.join(scr.display):
                os.write(fd,K['down']); pump(2,'❯ Yes, I trust'); os.write(fd,b'\r'); pump(12,r'shortcuts|Try "|/effort')
            pump(1)
        elif op=='gone':  # SECONDS PATTERN: it has left the screen by then
            sec,_,pat=arg.partition(' '); end=time.time()+float(sec)
            while re.search(pat,'\n'.join(scr.display)) and time.time()<end: pump(0.1)
            log.write(f'must not show {pat!r}: {not re.search(pat,chr(10).join(scr.display))}\n')
        elif op=='never':
            bad=re.search(arg,'\n'.join(scr.display)); log.write(f'must not show {arg!r}: {not bad}\n')
        elif op=='sh':
            import subprocess; subprocess.run(arg,shell=True); pump(0.3)
        elif op=='copy':
            import shutil; shutil.copy(*arg.split('|'))
        elif op=='lag':
            k,n=arg.split(); took=[]
            for _ in range(int(n)):
                was='\n'.join(scr.display); t=time.time(); os.write(fd,K.get(k,k.encode()))
                while '\n'.join(scr.display)==was and time.time()-t<2: pump(0.01)
                took.append(time.time()-t); pump(0.15)
            log.write(f'lag {k}: median {sorted(took)[len(took)//2]*1000:.0f} ms, worst {max(took)*1000:.0f} ms\n')
        elif op=='snap': pump(0.3); log.write(f'--- {arg}\n'+'\n'.join(l.rstrip() for l in scr.display)+'\n')
        log.flush()
except OSError as e: log.write(f'child ended: {e}\n'+'\n'.join(l.rstrip() for l in scr.display)+'\n')
finally:
    log.flush()
    def gone():
        try: return os.waitpid(pid,os.WNOHANG)[0]!=0
        except ChildProcessError: return True
    done=False
    try:
        for b in (b'\x1b',b'\x1b',b'\x15',b'/exit',b'\r'): os.write(fd,b); pump(0.4)
        for _ in range(40):
            if gone(): done=True; break
            pump(0.1)
    except OSError: done=gone()
    log.write(f'exited cleanly: {done}\n')
    if not done: os.kill(pid,signal.SIGTERM)
