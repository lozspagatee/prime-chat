# Group chat test: Alice (PC + phone), Bob and Carol on a fake Telegram server. Start, auto-join,
# key handout, photos (metadata removed), styles (single, 3, random), list order, mute, hide, key reset, device sync, new key when Carol leaves.
# Needs: pip install playwright pillow; Chrome.
import tempfile
from PIL import Image, ImageDraw
TESTJPG=tempfile.mktemp(suffix='.jpg'); _im=Image.new('RGB',(3000,2000),(36,87,214)); _d=ImageDraw.Draw(_im)
for _i in range(0,3000,200): _d.rectangle([_i,0,_i+100,2000],fill=(255,216,74))
_ex=_im.getexif(); _ex[0x013B]='SECRET-ARTIST-TAG'; _ex[0x010F]='SECRET-CAMERA'; _im.save(TESTJPG,quality=90,exif=_ex)
import http.server,threading,functools,json,time
from playwright.sync_api import sync_playwright
import os; ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
h=functools.partial(http.server.SimpleHTTPRequestHandler,directory=ROOT);h.log_message=lambda *a:None
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8771),h);threading.Thread(target=srv.serve_forever,daemon=True).start()
ACC={'alice':('100','Alice'),'bob':('200','Bob'),'carol':('300','Carol')}
G='-500'; GMEM={'alice','bob','carol'}
DIALOGS={'alice':[('200','Bob',False),(G,'Friends',True)],'bob':[('100','Alice',False),(G,'Friends',True)],'carol':[(G,'Friends',True)]}
FILES={};NAMES=[];store={};gmsgs=[];seq={a:0 for a in ACC};gseq=[0];Q=[];DEV={}
def aid(a): return ACC[a][0]
def acc_of(i): return [a for a in ACC if aid(a)==i][0]
def view(m,acc): return {**m,'out':m['from']==aid(acc),'fromName':ACC[acc_of(m['from'])][1]}
def server(dev,req):
    r=json.loads(req);acc=DEV[dev][1];me=aid(acc);op=r['op']
    if op=='dialogs': return json.dumps([{'id':i,'title':t,'group':g,'entity':{}} for i,t,g in DIALOGS[acc] ])
    if op=='participants': return json.dumps([aid(a) for a in GMEM])
    if op=='history':
        if r['peer']==G: return json.dumps([view(m,acc) for m in gmsgs])
        return json.dumps(store.get((acc,r['peer']),[]))
    if op=='delete':
        L=store.get((acc,me),[]);ids=set(r['ids']);L[:]=[m for m in L if m['id'] not in ids];return 'ok'
    if op=='download':
        return json.dumps({'b64':FILES[(r['peer'],r['id'],acc)]})
    if op=='send':
        peer=r['peer'];date=r['date']//1000
        if peer==G:
            gseq[0]+=1;m={'id':gseq[0],'text':r['text'],'media':False,'date':date,'from':me};gmsgs.append(m)
            if r.get('file'):
                for a in ACC: FILES[(G,m['id'],a)]=r['file']
                NAMES.append(r.get('name'))
            for d,(pg,a) in DEV.items():
                if d!=dev: Q.append((d,G,view(m,a)))
            return json.dumps(view(m,acc))
        seq[acc]+=1;m={'id':seq[acc],'out':True,'text':r['text'],'media':False,'date':date,'from':me};store.setdefault((acc,peer),[]).append(m)
        for d,(pg,a) in DEV.items():
            if a==acc and d!=dev: Q.append((d,peer,m))
        if peer!=me:
            pa=acc_of(peer);seq[pa]+=1;m2={**m,'id':seq[pa],'out':False};store.setdefault((pa,me),[]).append(m2)
            for d,(pg,a) in DEV.items():
                if a==pa: Q.append((d,me,m2))
        return json.dumps(m)
FAKE=r'''
const DEV=%s, ME=%s;
window.__skew=Number(localStorage.getItem('skew')||0); const _now=Date.now; Date.now=()=>_now()+window.__skew;
localStorage.setItem('pc.cfg',JSON.stringify({apiId:'1',apiHash:'0123456789abcdef0123456789abcdef'}));
const call=o=>window.srv(DEV,JSON.stringify(o)).then(r=>r==='ok'?r:JSON.parse(r));
window.PC_FAKE={deliver(cid,m){window.__deliver&&window.__deliver(cid,m)}};
window.PC_TRANSPORT={
 async connect(cfg,session,ask){if(!session){await ask('phone');await ask('code')}return 'fake'},
 async whoami(){return {id:ME[0],name:ME[1]}}, async dialogs(){return call({op:'dialogs'})},
 async participants(d){return call({op:'participants',peer:d.id})},
 async history(d){return call({op:'history',peer:d.id})},
 async send(d,text){return call({op:'send',peer:d.id,text,date:Date.now()})},
 async sendFile(d,bytes,caption){let b='';for(let i=0;i<bytes.length;i+=8192)b+=String.fromCharCode(...bytes.subarray(i,i+8192));return call({op:'send',peer:d.id,text:caption,date:Date.now(),file:btoa(b),name:PC.fileName()})},
 async download(d,m){const r=await call({op:'download',peer:d.id,id:m.id});return Uint8Array.from(atob(r.b64),c=>c.charCodeAt(0))},
 async selfHistory(){return call({op:'history',peer:ME[0]})},
 async selfSend(text){return call({op:'send',peer:ME[0],text,date:Date.now()})},
 async selfDelete(ids){await call({op:'delete',ids})},
 onMessage(fn){window.__deliver=fn}, async logout(){}
};'''
errs=[]
def log(*a): print(*a,flush=True)
with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome')
    def open_dev(name,acc):
        ctx=b.new_context(viewport={'width':1000,'height':700});pg=ctx.new_page();DEV[name]=(pg,acc)
        pg.add_init_script(FAKE%(json.dumps(name),json.dumps(ACC[acc])))
        pg.expose_function('srv',server)
        pg.on('pageerror',lambda e:errs.append(name+': '+str(e)))
        pg.on('console',lambda m:errs.append(name+' console: '+m.text) if m.type in('error','warning') else None)
        pg.bring_to_front();pg.goto('http://127.0.0.1:8771/index.html')
        for i in range(90):
            if pg.is_visible('#vLogin'): break
            pg.wait_for_timeout(1000)
        pg.fill('#loginIn','+65');pg.click('#loginBtn');pg.wait_for_timeout(200);pg.fill('#loginIn','1');pg.click('#loginBtn')
        return pg
    def pump(n=4):
        for _ in range(n):
            list(DEV.values())[0][0].wait_for_timeout(300)
            while Q:
                d,cid,m=Q.pop(0)
                if d in DEV: DEV[d][0].evaluate('([c,m])=>PC_FAKE.deliver(c,m)',[cid,m])
    def opengroup(pg): pg.click('.item:has-text("Friends")');pg.wait_for_timeout(600)
    def lines(pg): return ' | '.join(x for x in pg.inner_text('#log').split('\n') if x and not x.startswith('🔒 Dec'))
    A1=open_dev('A1','alice');A1.wait_for_selector('#vApp:not([hidden])',timeout=60000)
    B=open_dev('B','bob');B.wait_for_selector('#vApp:not([hidden])',timeout=60000)
    C=open_dev('C','carol');C.wait_for_selector('#vApp:not([hidden])',timeout=60000)
    log('1. three people signed in; Carol sees chats:',C.inner_text('#list').replace('\n',' '))
    opengroup(A1);A1.wait_for_selector('#gstart');A1.click('#gstart');pump()
    log('2. Alice started:',A1.inner_text('#convHead').replace('\n',' ')[:80])
    opengroup(B);B.wait_for_selector('#gjoin',timeout=5000);log('   Bob sees banner:',B.inner_text('#bar').split('\n')[0][:70]);B.click('#gjoin');pump(6)
    B.wait_for_selector('#compose',timeout=5000);log('3. Bob in:',B.inner_text('#convHead').replace('\n',' ')[:80])
    opengroup(C);C.wait_for_selector('#gjoin',timeout=5000);C.click('#gjoin');pump(6);C.wait_for_selector('#compose',timeout=5000)
    log('4. Carol in:',C.inner_text('#convHead').replace('\n',' ')[:80])
    for pg,t in [(A1,'hi all from Alice'),(B,'Bob here'),(C,'Carol says hey')]:
        pg.fill('#text',t);pg.press('#text','Enter');pump()
    for nm,pg in [('A1',A1),('B',B),('C',C)]:
        t=pg.inner_text('#log');log('5.',nm,'reads all:',all(x in t for x in ['hi all from Alice','Bob here','Carol says hey']))
    log('   Bob view:',lines(B)[:400])
    log('   group stored in Telegram:',[m['text'][:16] for m in gmsgs][-3:])
    # styles
    def set_style(pg,mode,rand=False,three=None,one=None):
        pg.click('#styleBtn');pg.wait_for_selector('#styleDlg[open]')
        pg.check(f'input[name=smode][value={mode}]')
        if mode=='single':
            if rand: pg.check('#sOneRand')
            else: pg.uncheck('#sOneRand'); pg.select_option('#sOne',one)
        if mode=='three':
            if rand: pg.check('#sThreeRand')
            else:
                pg.uncheck('#sThreeRand')
                for i in pg.query_selector_all('#sThree input:checked'): i.uncheck()
                for k in three: pg.check(f'#sThree input[value={k}]')
        pg.wait_for_timeout(200);prev=pg.inner_text('#sPreview');pg.click('#sDone');return prev
    log('S. Alice preview:',set_style(A1,'three',rand=True)[:60]);A1.screenshot(path='/tmp/s_style_btn.png')
    A1.click('#styleBtn');A1.wait_for_selector('#styleDlg[open]');A1.screenshot(path='/tmp/s_style.png');A1.click('#sCancel')
    log('   Bob preview:',set_style(B,'single',rand=True)[:60])
    log('   Carol preview:',set_style(C,'three',three=['kana','rune','emoji'])[:60])
    log('   buttons:',A1.inner_text('#styleBtn'),'|',B.inner_text('#styleBtn'),'|',C.inner_text('#styleBtn'))
    sent=[]
    for pg,nm in [(A1,'A'),(B,'B'),(C,'C')]:
        for i in range(3):
            t=f'style test {nm}{i}';sent.append(t);pg.fill('#text',t);pg.press('#text','Enter');pump(2)
    pump(3)
    for nm,pg in [('A1',A1),('B',B),('C',C)]:
        t=pg.inner_text('#log');log('   ',nm,'reads all 9:',all(x in t for x in sent))
    import importlib
    for m in gmsgs[-9:]:
        log('     stored:',m['text'][:24])
    # ordering, mute, hide
    def order(pg): return [x.strip() for x in pg.eval_on_selector_all('.item b',"els=>els.map(e=>e.textContent)")]
    log('L. Bob list before:',order(B))
    server('A1',json.dumps({'op':'send','peer':'200','text':'plain hello from Alice app','date':int(time.time()*1000)}));pump()
    log('   after Alice writes 1:1, Bob list:',order(B))
    B.click('.item:has-text("Friends")');B.wait_for_timeout(500);B.click('#chatMenuBtn');B.click('#cmMute');B.wait_for_timeout(200)
    B.click('.item:has-text("Alice")');B.wait_for_timeout(500)
    C.fill('#text','carol while bob looks elsewhere');C.press('#text','Enter');pump()
    log('   Bob list after group msg:',order(B),'| quiet dot:',B.is_visible('.item:has-text("Friends") .dot.quiet'))
    C.click('#chatMenuBtn');C.click('#cmHide');C.wait_for_timeout(300)
    log('H. Carol list after hiding:',order(C),'|',C.inner_text('#list').replace('\n',' / ')[:80])
    A1.fill('#text','sent while Carol hid it');A1.press('#text','Enter');pump()
    log('   Carol unread while hidden:',C.evaluate("PCApp.S.unread['-500']||0"))
    C.click('#hidToggle');C.click('.unhide');C.wait_for_timeout(300);log('   Carol list after unhide:',order(C))
    C.click('.item:has-text("Friends")');C.wait_for_timeout(800);log('   Carol reads message sent while hidden:','sent while Carol hid it' in C.inner_text('#log'))
    B.screenshot(path='/tmp/s_list.png');B.click('.item:has-text("Friends")');B.wait_for_timeout(600)
    # photo
    A1.set_input_files('#pick',TESTJPG);pump(6)
    for nm,pg in [('B',B),('C',C)]:
        pg.wait_for_selector('img.photo',timeout=15000)
        info=pg.evaluate('''async()=>{const im=[...document.querySelectorAll('img.photo')].pop();const b=new Uint8Array(await (await fetch(im.src)).arrayBuffer());const t=new TextDecoder('latin1').decode(b);return {w:im.naturalWidth,h:im.naturalHeight,bytes:b.length,tag:t.includes('SECRET-ARTIST-TAG')||t.includes('SECRET-CAMERA')}}''')
        log('P.',nm,'sees photo',info)
    stored=[FILES[k] for k in FILES][-1]
    import base64;raw=base64.b64decode(stored);log('   file on Telegram: name',NAMES[-1],'| starts with JPEG marker:',raw[12:15]==b'\xff\xd8\xff' or raw[:3]==b'\xff\xd8\xff','| caption:',gmsgs[-1]['text'][:20])
    # Bob resets keys, Alice rotates group key: Bob must still read
    B.click('#openSettings');B.click('#regen');B.click('#regen');B.wait_for_selector('#settings[open]',timeout=90000);B.wait_for_timeout(500);log('K. Bob reset:',B.inner_text('#regenMsg')[:90]);B.click('#closeSettings');pump(6)
    A1.click('#chatMenuBtn');A1.click('#cmKey');pump(6)
    A1.fill('#text','after Bob changed keys');A1.press('#text','Enter');pump()
    log('   Bob reads after his key reset + new group key:','after Bob changed keys' in B.inner_text('#log'))
    log('   Alice sees:',[x for x in A1.inner_text('#log').split('\n') if 'updated their keys' in x][:1])
    # Alice's phone via key transfer
    A1.click('#openSettings');A1.fill('#sharePass','correct horse battery');A1.click('#shareKeys');A1.wait_for_timeout(1500);A1.click('#closeSettings')
    A2=open_dev('A2','alice');A2.wait_for_selector('#vKeys:not([hidden])',timeout=30000);A2.fill('#keysPass','correct horse battery');A2.click('#keysForm button.pri');A2.wait_for_selector('#vApp:not([hidden])',timeout=30000)
    opengroup(A2);A2.wait_for_timeout(800);log('6. Alice phone reads group:','Carol says hey' in A2.inner_text('#log'))
    # remove Carol
    GMEM.discard('carol')
    for d in DEV.values(): d[0].evaluate("window.__skew+=5*60e3;localStorage.setItem('skew',window.__skew)")
    B.bring_to_front();B.evaluate('PCApp.tick()');pump(6)
    log('7. after Carol removed, Bob sees:',lines(B).split(' | ')[-2:])
    B.fill('#text','secret plans without Carol');B.press('#text','Enter');pump()
    log('   Alice reads it:','secret plans without Carol' in A1.inner_text('#log'),'| Alice phone:','secret plans without Carol' in A2.inner_text('#log'))
    C.reload();C.wait_for_selector('#vApp:not([hidden])',timeout=30000);opengroup(C);C.wait_for_timeout(800)
    log('   Carol (removed) reads it:','secret plans without Carol' in C.inner_text('#log'),'| last line Carol sees:',C.inner_text('#log').split('\n')[-2][:60])
    rot=[m for m in gmsgs if m['from']=='200'][-2:]
    log('   rotations sent:',sum(1 for m in gmsgs if m['text'].startswith('🔐'))-3,'key messages total in group:',sum(1 for m in gmsgs if m['text'].startswith('🔐')))
    B.evaluate("document.querySelector('img.photo').scrollIntoView()");B.screenshot(path='/tmp/sg_bob.png')
    log('errors:',[e for e in errs if '404' not in e][:8])
    b.close()
srv.shutdown()
