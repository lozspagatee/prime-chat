import fs from 'fs'; new Function(fs.readFileSync(new URL('../js/crypto.js', import.meta.url), 'utf8'))();
const P=globalThis.PC;
const A=await P.makeKeys(512), B=await P.makeKeys(512);
let ok=true;const chk=(c,m)=>{if(!c){ok=false;console.log('FAIL',m)}};
for(const st of Object.keys(P.STY)){
  const inv=P.inviteText(A,st); const pi=P.parseWire(inv); chk(pi&&pi.type==='invite'&&pi.n===A.n,'invite '+st);
  const s=P.rnd(32); const acc=P.acceptText(B,pi.n,s,st); const pa=P.parseWire(acc); chk(pa&&pa.type==='accept'&&pa.n===B.n,'accept '+st);
  const s2=P.rsaDec(pa.enc,A); chk(s2&&s2.every((v,i)=>v===s[i]),'secret '+st);
  const LA=await P.makeLink(s2), LB=await P.makeLink(s);
  for(const t of ['hi','héllo 🌍 你好']){const ct=await P.sealText(t,LB,st);const pm=P.parseWire(ct);const r=pm&&await P.unseal(pm.bytes,[LA]);chk(r&&r.text===t,'msg '+st);
    const own=await P.unseal(pm.bytes,[LB]);chk(own&&own.text===t,'own '+st)}
  console.log(st, 'invite', [...inv.replace(/^🔐 /u,'')].length, 'accept', [...acc].length, 'telegram len', acc.length);
}
// plain texts must stay plain
for(const t of ['ok','hello there','lol!!!','12345','👍','https://t.me/x', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaa']) chk(P.parseWire(t)===null||P.parseWire(t).type==='msg','plain '+t);
let msgish=0;for(const t of ['ok','hello','lol!!!','12345','👍','yes','see you at 7','aaaaaaaaaaaaaaaaaaa']) if(P.parseWire(t)) msgish++;
console.log('plain words that look like ciphertext:',msgish);
// wrong key cannot open accept
chk(P.rsaDec(P.parseWire(P.acceptText(B,A.n,P.rnd(32),'cjk')).enc,B)===null,'wrong key');
console.log(ok?'ALL OK':'FAILURES');
