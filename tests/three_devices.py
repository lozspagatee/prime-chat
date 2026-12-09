# Simulates Alice (PC + phone) and Bob on a fake Telegram server: invite, device sync,
# passphrase key transfer, key rotation, expiry, forget-on-close, Get keys. Needs: pip install playwright; Chrome.
import http.server,threading,functools,json,time,sys
from playwright.sync_api import sync_playwright
import os; ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
h=functools.partial(http.server.SimpleHTTPRequestHandler,directory=ROOT);h.log_message=lambda *a:None
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8770),h);threading.Thread(target=srv.serve_forever,daemon=True).start()
ACC={'alice':('100','Alice'),'bob':('200','Bob')}
store={};seq={'alice':0,'bob':0};Q=[]
DEV={}  # name -> (page, account)
def msgs(o,p): return store.setdefault((o,p),[])
def acc_of_id(i): return [a for a,(x,_) in ACC.items() if x==i][0]
def server(dev, req):
    r=json.loads(req); acc=DEV[dev][1]; me=ACC[acc][0]
    op=r['op']
    if op=='history': return json.dumps(msgs(acc, r['peer']))
    if op=='send':
        peer=r['peer']; date=r['date']//1000
        seq[acc]+=1; m={'id':seq[acc],'out':True,'text':r['text'],'media':False,'date':date}; msgs(acc,peer).append(m)
        for d,(pg,a) in DEV.items():
            if a==acc and d!=dev: Q.append((d,peer,m))
        if peer!=me:
            pa=acc_of_id(peer); seq[pa]+=1; m2={'id':seq[pa],'out':False,'text':r['text'],'media':False,'date':date}; msgs(pa,me).append(m2)
            for d,(pg,a) in DEV.items():
                if a==pa: Q.append((d,me,m2))
        return json.dumps(m)
    if op=='delete':
        L=msgs(acc,me); ids=set(r['ids']); L[:]=[m for m in L if m['id'] not in ids]; return 'ok'
FAKE=r'''
const DEV=%s, ME=%s, PEER=%s;
window.__skew=Number(localStorage.getItem('skew')||0); const _now=Date.now; Date.now=()=>_now()+window.__skew;
localStorage.setItem('pc.cfg',JSON.stringify({apiId:'1',apiHash:'0123456789abcdef0123456789abcdef'}));
const call=o=>window.srv(DEV,JSON.stringify(o)).then(JSON.parse);
window.PC_FAKE={deliver(cid,m){window.__deliver&&window.__deliver(cid,m)}};
window.PC_TRANSPORT={
 async connect(cfg,session,ask){if(!session){await ask('phone');await ask('code')}return 'fake'},
 async whoami(){return {id:ME[0],name:ME[1]}}, async dialogs(){return [{id:PEER[0],title:PEER[1],entity:{}}]},
 async history(d){return call({op:'history',peer:PEER[0]})},
 async send(d,text){return call({op:'send',peer:PEER[0],text,date:Date.now()})},
 async selfHistory(){return call({op:'history',peer:ME[0]})},
 async selfSend(text){return call({op:'send',peer:ME[0],text,date:Date.now()})},
 async selfDelete(ids){await window.srv(DEV,JSON.stringify({op:'delete',ids}))},
 onMessage(fn){window.__deliver=fn}, async logout(){}
};'''
errs=[]
def log(*a): print(*a,flush=True)
with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome')
    ctxs={}
    def open_dev(name,acc,ctx=None):
        me=ACC[acc]; peer=ACC['bob' if acc=='alice' else 'alice']
        ctx=ctx or b.new_context(viewport={'width':1000,'height':700}); ctxs[name]=ctx
        pg=ctx.new_page(); DEV[name]=(pg,acc)
        pg.add_init_script(FAKE%(json.dumps(name),json.dumps(me),json.dumps(peer)))
        pg.expose_function('srv',server)
        pg.on('pageerror',lambda e:errs.append(name+': '+str(e)))
        pg.on('console',lambda m:errs.append(name+' console: '+m.text) if m.type in('error','warning') else None)
        pg.bring_to_front(); pg.goto('http://127.0.0.1:8770/index.html')
        pg.wait_for_selector('#vLogin:not([hidden])',timeout=60000)
        pg.fill('#loginIn','+65');pg.click('#loginBtn');pg.wait_for_timeout(200);pg.fill('#loginIn','1');pg.click('#loginBtn')
        return pg
    def pump(n=4):
        for _ in range(n):
            any(d[0].wait_for_timeout(250) for d in list(DEV.values())[:1])
            while Q:
                d,cid,m=Q.pop(0)
                if d in DEV: DEV[d][0].evaluate('([c,m])=>PC_FAKE.deliver(c,m)',[cid,m])
    def fps(pg): return pg.evaluate("Object.values(PCApp.S.chats).map(c=>c.links.map(l=>l.fp).join(','))")
    def logtext(pg): return ' | '.join(x for x in pg.inner_text('#log').split('\n') if x and not x.startswith('🔒 Dec') and 'Dec ' not in x[:6])
    A1=open_dev('A1','alice'); A1.wait_for_selector('#vApp:not([hidden])',timeout=20000)
    B=open_dev('B','bob'); B.wait_for_selector('#vApp:not([hidden])',timeout=60000)
    log('1. both signed in')
    A1.click('.item');A1.wait_for_selector('#inv');A1.click('#inv');pump()
    B.click('.item');B.wait_for_selector('#accept');B.click('#accept');pump()
    A1.wait_for_selector('#compose');B.wait_for_selector('#compose')
    A1.fill('#text','hello from Alice PC');A1.press('#text','Enter');pump()
    B.fill('#text','hi Alice');B.press('#text','Enter');pump()
    log('   B sees:',logtext(B))
    # 2. share keys
    A1.click('#openSettings');A1.fill('#sharePass','correct horse battery');A1.click('#shareKeys');A1.wait_for_timeout(1500);log('2. share:',A1.inner_text('#shareMsg'));A1.click('#closeSettings')
    # 3. phone
    A2=open_dev('A2','alice');A2.wait_for_selector('#vKeys:not([hidden])',timeout=20000)
    A2.fill('#keysPass','wrong passphrase');A2.click('#keysForm button.pri');A2.wait_for_timeout(1500);log('3. wrong pass:',A2.inner_text('#keysMsg'))
    A2.fill('#keysPass','correct horse battery');A2.click('#keysForm button.pri');A2.wait_for_selector('#vApp:not([hidden])',timeout=20000)
    A2.click('.item');A2.wait_for_timeout(800);log('   A2 (phone) sees:',logtext(A2))
    A2.wait_for_selector('#compose',timeout=3000)
    A2.fill('#text','sent from phone');A2.press('#text','Enter');pump()
    log('   B sees phone msg:', 'sent from phone' in B.inner_text('#log'),'| A1 sees phone msg:', 'sent from phone' in A1.inner_text('#log'))
    # 4. lifetime
    A1.bring_to_front();A1.select_option('#life','3600');pump(2);B.bring_to_front();B.evaluate('PCApp.tick()');B.evaluate("window.dispatchEvent(new Event('focus'))");pump(6);A1.bring_to_front()
    log('4. after lifetime set: B header:',B.inner_text('#convHead').replace('\n',' '))
    log('   fps A1',fps(A1),'A2',fps(A2),'B',fps(B))
    A1.fill('#text','after rotation');A1.press('#text','Enter');pump()
    log('   rotation msg readable: B',('after rotation' in B.inner_text('#log')),'A2',('after rotation' in A2.inner_text('#log')))
    selfmsgs=len(store.get(('alice','100'),[]));log('   Alice Saved Messages count:',selfmsgs)
    # 5. jump 2 hours
    for d in DEV.values(): d[0].evaluate("window.__skew+=2*3600e3+10*60e3;localStorage.setItem('skew',window.__skew)")
    log('   focus:',{k:v[0].evaluate('document.hasFocus()') for k,v in DEV.items()})
    for d in DEV.values(): d[0].evaluate('PCApp.tick()')
    pump(6)
    B.bring_to_front();B.evaluate('PCApp.tick()');pump(4);A1.bring_to_front();A1.evaluate('PCApp.tick()');pump(4)
    log('5. after +2h: fps A1',fps(A1),'A2',fps(A2),'B',fps(B))
    log('   Alice Saved Messages count:',len(store.get(('alice','100'),[])))
    B.reload();B.wait_for_selector('#vApp:not([hidden])',timeout=20000);B.click('.item');B.wait_for_timeout(1000)
    log('   B after reload:',logtext(B))
    B.fill('#text','still talking after expiry');B.press('#text','Enter');pump()
    log('   A1 gets new msg:','still talking after expiry' in A1.inner_text('#log'),'A2:','still talking after expiry' in A2.inner_text('#log'))
    for d in DEV.values(): d[0].evaluate("window.__skew+=6*60e3;localStorage.setItem('skew',window.__skew)")
    for d in DEV.values(): d[0].evaluate('PCApp.tick()')
    pump(4)
    log('5b. +6 min grace: fps A1',fps(A1),'A2',fps(A2),'B',fps(B),'| Alice Saved Messages:',len(store.get(('alice','100'),[])))
    for nm,pg in [('A1',A1),('A2',A2),('B',B)]: log('   ',nm,pg.evaluate("Object.values(PCApp.S.chats).map(c=>c.links.map(l=>l.fp+' age '+Math.round((Date.now()-l.t)/60000)+'m'+(l.rsa?' rsa':'')).join(', '))"), pg.evaluate("Object.values(PCApp.S.chats).map(c=>c.rots.map(r=>r.id+' '+Math.round((Date.now()-r.t)/60000)+'m').join(','))"))
    log('   "after rotation" now on A1:','after rotation' in A1.inner_text('#log'))
    # 6. forget mode on phone
    A2.click('#openSettings');A2.check('input[name=mode][value=forget]');A2.click('#closeSettings');A2.wait_for_timeout(300)
    ctx=ctxs['A2'];A2.close();del DEV['A2']
    A2b=open_dev('A2','alice',ctx);
    r=A2b.wait_for_selector('#vKeys:not([hidden])',timeout=20000);log('6. phone in forget mode asks for keys again:',bool(r))
    A2b.fill('#keysPass','correct horse battery');A2b.click('#keysForm button.pri');A2b.wait_for_selector('#vApp:not([hidden])',timeout=20000);A2b.click('.item');A2b.wait_for_timeout(1000)
    log('   phone reads newest:','still talking after expiry' in A2b.inner_text('#log'))
    # 7. device that made its own keys, then uses Get keys
    A3=open_dev('A3','alice');A3.wait_for_selector('#vKeys:not([hidden])',timeout=20000);A3.click('#keysNew');A3.wait_for_selector('#vApp:not([hidden])',timeout=60000)
    A3.click('.item');A3.wait_for_timeout(800);log('7. A3 with its own keys reads newest:','still talking after expiry' in A3.inner_text('#log'))
    A3.click('#openSettings');A3.fill('#getPass','wrong one');A3.click('#getKeys');A3.wait_for_timeout(2500);log('   wrong pass:',A3.inner_text('#getMsg'))
    A3.fill('#getPass','correct horse battery');A3.click('#getKeys');A3.wait_for_timeout(3500);log('   get keys:',A3.inner_text('#getMsg'));A3.click('#closeSettings')
    A3.click('.item');A3.wait_for_timeout(800);log('   A3 reads newest now:','still talking after expiry' in A3.inner_text('#log'))
    log('   invite as stored in Telegram:',[m['text'][:14] for m in store[('bob','100')] if m['text'].startswith('🔐')][:1])
    A1.screenshot(path='/tmp/s3_alice.png');B.screenshot(path='/tmp/s3_bob.png')
    log('errors:',[e for e in errs if '404' not in e][:8])
    b.close()
srv.shutdown()
