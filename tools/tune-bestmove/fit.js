const path=require('path'), ROOT=path.resolve(__dirname,'../..'), OUT=process.env.TUNE_OUT||'/tmp/tune'; require('fs').mkdirSync(OUT,{recursive:true});
const fs=require('fs');const D=JSON.parse(fs.readFileSync(path.join(OUT,'feat.json')));
const PHI = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
// Starting point = the weights in solver.js. FIX=hT,hL,hz (env) keeps those at their start values (e.g. FIX0=1 sets the
// two-turn plan terms to 0 to compare with the model without them).
const SV=require(path.join(ROOT,'assets/solver.js'));const W0=Object.assign({},SV.BMW);
const H2BAR=process.env.OLDBAR?{eo:.447,lo:.121,em:.405,lm:.122}:SV._.H2BAR; // OLDBAR=1 for features rated before 2026-12-15
if(process.env.FIX0){W0.hT=0;W0.hL=0;W0.hz=0;}
const FIX=new Set((process.env.FIX||(process.env.FIX0?'hT,hL,hz':'')).split(',').filter(Boolean));
const KEYS=Object.keys(W0).filter(k=>!FIX.has(k));
function pred(x,W){const f=x.f;
  const meNext=W.meS*(f.eBeing+W.meTask*f.eTaskMe)+W.meFl*f.myFlP+W.meHold*f.hold, oppNext=W.oTask*f.eTaskOpp+W.oLeg*f.pLeg+W.oBeing*f.pBeing+W.oFlare*f.fpow+W.oKeep*f.fkeep+W.oPend*f.pendP;
  const mat=W.up*f.up+W.pc*f.pc+W.flow*f.draws+(W.spots||0)*((f.spM||0)-(f.spO||0)), L=f.me-f.op+mat;
  const hm=W.hT*(f.e2m-H2BAR.em)+W.hL*(f.l2m-H2BAR.lm), ho=W.hT*(f.e2o-H2BAR.eo)+W.hL*(f.l2o-H2BAR.lo), rM=Math.max(.3,W.MU+W.hz*hm), rO=Math.max(.3,W.MU+W.hz*ho);
  let Rm,Ro; if(x.endTrig){Rm=0;Ro=1}else if(f.trig){Rm=1;Ro=1}else{
    let ko=oppNext>=9-f.op?1:1+Math.ceil(Math.max(0,9-f.op-oppNext)/rO); if(x.oppDeck!=null) ko=Math.min(ko,Math.max(1,Math.ceil(x.oppDeck/1.3)));
    let km=1+Math.ceil(Math.max(0,9-f.me-meNext)/rM); if(f.deckAfter!=null) km=Math.min(km,Math.max(1,Math.ceil(f.deckAfter/1.3)));
    if(ko<=km){Rm=ko;Ro=ko+1}else{Rm=km+1;Ro=km+1}}
  const later=(R,d)=>R>=2?W.MU*(R-1)+d*(1+W.hz*(R-2)):0;
  const m=L+(Rm?meNext+later(Rm,hm):0)-(Ro?oppNext+later(Ro,ho):0), sd=Math.max(.35,W.SIG*Math.sqrt(Rm+Ro));
  return PHI((m+W.tb*f.tb)/sd);}
const ll=(set,W)=>set.reduce((a,x)=>{const p=Math.min(1-1e-4,Math.max(1e-4,pred(x,W)));return a-Math.log(x.win?p:1-p)},0)/set.length;
const brier=(set,W)=>set.reduce((a,x)=>a+(pred(x,W)-x.win)**2,0)/set.length;
const acc=(set,W)=>set.filter(x=>(pred(x,W)>.5)===!!x.win).length/set.length;
// check
console.log('check default ll',ll(D,W0).toFixed(4));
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
