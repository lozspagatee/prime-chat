# Group chat test: Alice (PC + phone), Bob and Carol on a fake Telegram server. Start, auto-join,
# key handout, device sync, and a new key when Carol leaves. Needs: pip install playwright; Chrome.
import http.server,threading,functools,json,time
from playwright.sync_api import sync_playwright
import os; ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
h=functools.partial(http.server.SimpleHTTPRequestHandler,directory=ROOT);h.log_message=lambda *a:None
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8771),h);threading.Thread(target=srv.serve_forever,daemon=True).start()
ACC={'alice':('100','Alice'),'bob':('200','Bob'),'carol':('300','Carol')}
G='-500'; GMEM={'alice','bob','carol'}
DIALOGS={'alice':[('200','Bob',False),(G,'Friends',True)],'bob':[('100','Alice',False),(G,'Friends',True)],'carol':[(G,'Friends',True)]}
store={};gmsgs=[];seq={a:0 for a in ACC};gseq=[0];Q=[];DEV={}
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
    if op=='send':
        peer=r['peer'];date=r['date']//1000
        if peer==G:
            gseq[0]+=1;m={'id':gseq[0],'text':r['text'],'media':False,'date':date,'from':me};gmsgs.append(m)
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
    A1.screenshot(path='/tmp/sg_alice.png');B.screenshot(path='/tmp/sg_bob.png')
    log('errors:',[e for e in errs if '404' not in e][:8])
    b.close()
srv.shutdown()
