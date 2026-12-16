const path=require('path'), ROOT=path.resolve(__dirname,'../..'), OUT=process.env.TUNE_OUT||'/tmp/tune'; require('fs').mkdirSync(OUT,{recursive:true});
const fs=require('fs');const D=JSON.parse(fs.readFileSync(path.join(OUT,'feat.json')));
const LTBAR=process.env.LTBAR!=null?+process.env.LTBAR:D.reduce((a,x)=>a+(x.f.ltM||0),0)/D.length; console.log('LTBAR',LTBAR.toFixed(3));
const PHI = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
// Starting point = the weights in solver.js. FIX=hT,hL,hz (env) keeps those at their start values (e.g. FIX0=1 sets the
// two-turn plan terms to 0 to compare with the model without them).
const SV=require(path.join(ROOT,'assets/solver.js'));const W0=Object.assign({},SV.BMW);
// DISC=<returns rows json>: mark turns with a discard action (x.disc = 1) and fit its draw separately (W.flowD).
if(process.env.DISC){const R=JSON.parse(fs.readFileSync(process.env.DISC));const Dset=new Set(R.map(r=>r.g+'|'+r.t+'|'+r.p));D.forEach(x=>{x.disc=Dset.has(x.g+'|'+x.turn+'|'+x.A)?1:0});if(W0.flowD==null)W0.flowD=W0.flow;}
// Threats to your pieces next turn (2026-12-16): from the opponent previews' list of [hold chance, weighted kill, legends killed]
// per possible card, the expected WORST card they hold (independent holdings; the opponent usually summons one killer):
// x.kx = expected weighted kill (common 1, heroic 2, legendary 3), x.kl = expected legendary pieces of yours destroyed, x.mL = your
// legendary pieces on the board (some get destroyed by lines the previews don't see: flares, two-summon turns).
const S0=fs.existsSync(path.join(OUT,'samples.json'))?JSON.parse(fs.readFileSync(path.join(OUT,'samples.json'))):[];const SB=new Map(S0.map(x=>[x.g+'|'+x.turn+'|'+x.A,x.pos.board]));
const emaxOf=(L,j)=>{let q=1,e=0;for(const r of L.slice().sort((u,v)=>v[j]-u[j])){e+=q*r[0]*r[j];q*=1-r[0];}return e;};
D.forEach(x=>{const L=x.f.pvOLst||[];x.kx=x.f.kx??emaxOf(L,1);x.kl=x.f.kl??emaxOf(L,2);const b=SB.get(x.g+'|'+x.turn+'|'+x.A);x.mL=x.f.mL!=null?x.f.mL:b?Object.values(b).filter(v=>v===3).length:0;});
const KB={x:D.reduce((a,x)=>a+x.kx,0)/D.length,l:D.reduce((a,x)=>a+x.kl,0)/D.length,m:D.reduce((a,x)=>a+x.mL,0)/D.length};console.log('risk means',JSON.stringify(KB));
if(process.env.RISK){for(const k of ['kL','kM','kX'])if(W0[k]==null)W0[k]=0;}
const H2BAR=process.env.OLDBAR?{eo:.447,lo:.121,em:.405,lm:.122}:SV._.H2BAR; // OLDBAR=1 for features rated before 2026-12-15
if(process.env.FIX0){W0.hT=0;W0.hL=0;W0.hz=0;}
const FIX=new Set((process.env.FIX||(process.env.FIX0?'hT,hL,hz':'')).split(',').filter(Boolean));
const KEYS=Object.keys(W0).filter(k=>!FIX.has(k));
function pred(x,W){const f=x.f;
  const meNext=W.meS*(f.eBeing+W.meTask*f.eTaskMe)+W.meFl*f.myFlP+W.meHold*f.hold, oppNext=W.oTask*f.eTaskOpp+W.oLeg*f.pLeg+W.oBeing*f.pBeing+W.oFlare*f.fpow+W.oKeep*f.fkeep+W.oPend*f.pendP+(W.kL||0)*x.kl+(W.kM||0)*(x.mL-KB.m)+(W.kX||0)*x.kx;
  const mat=W.up*f.up+W.pc*f.pc+W.flow*(f.draws-(x.disc||0))+(W.flowD??W.flow)*(x.disc||0)+(W.spots||0)*((f.spM||0)-(f.spO||0))+(W.lt||0)*((f.ltM||0)-LTBAR), L=f.me-f.op+mat;
  const hm=W.hT*(f.e2m-H2BAR.em)+W.hL*(f.l2m-H2BAR.lm), ho=W.hT*(f.e2o-H2BAR.eo)+W.hL*(f.l2o-H2BAR.lo), rM=Math.max(.3,W.MU+W.hz*hm), rO=Math.max(.3,W.MU+W.hz*ho);
  const persist=(R)=>process.env.LIN?1+W.hz*(R-2):(W.hz>=1?R-1:(1-W.hz**(R-1))/(1-W.hz)); // LIN=1: the old linear share
  const later=(R,d)=>R>=2?W.MU*(R-1)+d*persist(R):0;
  const one=(Rm,Ro)=>{const m=L+(Rm?meNext+later(Rm,hm):0)-(Ro?oppNext+later(Ro,ho):0), sd=Math.max(.35,W.SIG*Math.sqrt(Rm+Ro));return PHI((m+W.tb*f.tb)/sd)};
  if(x.endTrig)return one(0,1); if(f.trig)return one(1,1);
  // Turns left as a mix of the two nearest whole numbers (SMOOTH=0: the old rounding up), so one card more or less in a deck
  // can't swing a whole turn.
  const mix=c=>{if(process.env.SMOOTH==='0'){return [[Math.ceil(c),1]]}const v=Math.max(1,c+.5),SPR=+(process.env.SPR||0),sd=SPR*c;if(sd<.3){const k=Math.floor(v),fr=v-k;return fr<1e-9?[[k,1]]:[[k,1-fr],[k+1,fr]]}
    const out=[];let tot=0;for(let k=Math.max(1,Math.floor(v-2.5*sd));k<=Math.floor(v+2.5*sd);k++){const w=PHI((k+1-v)/sd)-PHI((k-v)/sd);if(w>1e-4){out.push([k,w]);tot+=w}}return out.map(([k,w])=>[k,w/tot])};
  const koC=oppNext>=9-f.op?null:Math.max(0,9-f.op-oppNext)/rO, kmC=Math.max(0,9-f.me-meNext)/rM;
  const KO=koC==null?[[1,1]]:mix(koC).map(([k,w])=>[1+k,w]), KM=mix(kmC).map(([k,w])=>[1+k,w]);
  // Turns until a deck runs out: cards left / draws per turn, spread by how much the draws vary (DS × √turns; DS=0: none).
  const DR=+(process.env.DR||1.15),DS=+(process.env.DS??.7);
  const mixD=d=>{const c=d/DR;const sd=DS*Math.sqrt(c);if(sd<.3)return mix(c);const v=Math.max(1,c+.5),out=[];let tot=0;for(let k=Math.max(1,Math.floor(v-2.5*sd));k<=Math.floor(v+2.5*sd);k++){const w=PHI((k+1-v)/sd)-PHI((k-v)/sd);if(w>1e-4){out.push([k,w]);tot+=w}}return out.map(([k,w])=>[k,w/tot])};
  const capO=x.oppDeck!=null?mixD(x.oppDeck):null, capM=f.deckAfter!=null?mixD(f.deckAfter):null;
  const cap=(A,C)=>!C?A:A.flatMap(([a,w])=>C.map(([c,u])=>[Math.max(1,Math.min(a,c)),w*u]));
  let P=0;for(const [ko,wo] of cap(KO,capO))for(const [km,wm] of cap(KM,capM))P+=wo*wm*(ko<=km?one(ko,ko+1):one(km+1,km+1));
  return P;}
const ll=(set,W)=>set.reduce((a,x)=>{const p=Math.min(1-1e-4,Math.max(1e-4,pred(x,W)));return a-Math.log(x.win?p:1-p)},0)/set.length;
const brier=(set,W)=>set.reduce((a,x)=>a+(pred(x,W)-x.win)**2,0)/set.length;
const acc=(set,W)=>set.filter(x=>(pred(x,W)>.5)===!!x.win).length/set.length;
// check
console.log('check default ll',ll(D,W0).toFixed(4));if(process.env.ONLYLL)process.exit(0);
const toW=v=>{const W=Object.assign({},W0);KEYS.forEach((k,i)=>W[k]=v[i]);W.MU=Math.max(.2,W.MU);W.SIG=Math.max(.3,W.SIG);return W};
const v0=KEYS.map(k=>W0[k]), scale=KEYS.map(k=>Math.max(.1,Math.abs(W0[k])));
const LAM=+process.argv[2]||0.002;
const obj=(set,v)=>ll(set,toW(v))+LAM*v.reduce((a,x,i)=>a+((x-v0[i])/scale[i])**2,0);
function nm(f,x0,iters=3000){const n=x0.length;let S=[x0.slice()];for(let i=0;i<n;i++){const y=x0.slice();y[i]+=scale[i]*.5;S.push(y)}let F=S.map(f);
  for(let it=0;it<iters;it++){const o=[...S.keys()].sort((a,b)=>F[a]-F[b]);S=o.map(i=>S[i]);F=o.map(i=>F[i]);
    const c=Array(n).fill(0);for(let i=0;i<n;i++)for(let j=0;j<n;j++)c[j]+=S[i][j]/n;
    const r=c.map((x,j)=>x+(x-S[n][j])),fr=f(r);
    if(fr<F[0]){const e=c.map((x,j)=>x+2*(x-S[n][j])),fe=f(e);if(fe<fr){S[n]=e;F[n]=fe}else{S[n]=r;F[n]=fr}}
    else if(fr<F[n-1]){S[n]=r;F[n]=fr}else{const k=c.map((x,j)=>x+.5*(S[n][j]-x)),fk=f(k);if(fk<F[n]){S[n]=k;F[n]=fk}else{for(let i=1;i<=n;i++){S[i]=S[i].map((x,j)=>S[0][j]+.5*(x-S[0][j]));F[i]=f(S[i])}}}
    if(Math.abs(F[n]-F[0])<1e-7)break;}
  return S[0];}
const fitOn=set=>{let v=v0;for(let r=0;r<3;r++)v=nm(x=>obj(set,x),v);return v};
// 5-fold CV by game
const games=[...new Set(D.map(x=>x.g))].sort((a,b)=>a-b);let cvNew=0,cvOld=0,bn=0,bo=0,an=0,ao=0;
for(let k=0;k<5;k++){const test=D.filter(x=>games.indexOf(x.g)%5===k),train=D.filter(x=>games.indexOf(x.g)%5!==k);
  const W=toW(fitOn(train));cvNew+=ll(test,W)*test.length;cvOld+=ll(test,W0)*test.length;bn+=brier(test,W)*test.length;bo+=brier(test,W0)*test.length;an+=acc(test,W)*test.length;ao+=acc(test,W0)*test.length;}
const N=D.length;console.log(`CV logloss old ${(cvOld/N).toFixed(4)} new ${(cvNew/N).toFixed(4)} | brier old ${(bo/N).toFixed(4)} new ${(bn/N).toFixed(4)} | acc old ${(ao/N).toFixed(3)} new ${(an/N).toFixed(3)}`);
const Wall=toW(fitOn(D));console.log('full fit',JSON.stringify(Object.fromEntries(Object.entries(Wall).map(([k,v])=>[k,+v.toFixed(3)]))));
fs.writeFileSync(path.join(OUT,'W.json'),JSON.stringify(Wall));
