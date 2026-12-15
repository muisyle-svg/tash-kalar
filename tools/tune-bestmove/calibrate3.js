// Colour task calibration (2026-12-15): claim chances of the colour tasks by distance (Red/Green/Color Conquest, Red/Green
// Legends, Rainbow Dominance) and of the colour summoning tasks by the beings ready on such squares. Prints COLOR_P and
// SUMMON_P for assets/solver.js (run extract.js first; see README). Rates are made monotone in the distance (weighted
// pool-adjacent-violators), so that thin cells can't make a step closer look worse.
const path=require('path'),ROOT=path.resolve(__dirname,'../..'),OUT=process.env.TUNE_OUT||'/tmp/tune';
const SV=require(path.join(ROOT,'assets/solver.js')),cards=require(path.join(ROOT,'data/cards.json'));SV.setCards(cards);
const S=require(path.join(OUT,'samples.json')),CARD=SV._.CARD();
const nxt=(i,d)=>{for(let k=1;k<=d;k++){const a=S[i+k-1],b=S[i+k];if(!b||b.g!==a.g||b.turn!==a.turn+1||b.A===a.A)return null}return S[i+d]};
const C={},add=(k,w,y)=>{const r=(C[k]=C[k]||{})[w]=(C[k]||{})[w]||[0,0];r[0]++;r[1]+=y;};
const SUM=new Set(['Red Summoning','Green Summoning','Colored Summoning']);
for(let i=0;i<S.length;i++){const x=S[i],x1=nxt(i,1),x2=nxt(i,2),x3=nxt(i,3);const b=SV._.initState(x.pos).b;
  const guess=[...(x.info.oppBeings||[]),...(x.info.oppLegs||[]),...(x.info.oppPend?[[x.info.oppPend,1]]:[])];
  const realB=[...(x.bHand||[]).filter(c=>CARD[c]).map(n=>[n,1]),...(x.bPend&&CARD[x.bPend]?[[x.bPend,1]]:[])];
  for(const t of x.pos.offer){
    const c1=x.bClaim===t?1:0;
    if(SUM.has(t)){ add('g'+SV._.summonKey(b,-1,t,guess),'t1',c1); add('k'+SV._.summonKey(b,-1,t,realB),'t1',c1); continue; }
    const kB=SV._.colorKey(b,-1,t), kA=SV._.colorKey(b,1,t); if(kB==null) continue;
    add(kB,'t1',c1);
    if(x2) add(kB,'o2',!c1&&!(x1&&x1.bClaim===t)&&x2.bClaim===t?1:0);
    if(x3) add(kA,'m2',x1.bClaim!==t&&x.bClaim!==t&&!(x2&&x2.bClaim===t)&&x3.bClaim===t?1:0);
  }}
// Weighted PAVA: rates nonincreasing along `order`.
function pava(order,w){const bl=[];for(const k of order){const r=(C[k]||{})[w]||[0,0];bl.push({ks:[k],n:r[0],y:r[1]});
  while(bl.length>1){const a=bl[bl.length-2],b=bl[bl.length-1];const ra=a.n?a.y/a.n:1,rb=b.n?b.y/b.n:0;if(rb<=ra||!b.n)break;bl.splice(-2,2,{ks:[...a.ks,...b.ks],n:a.n+b.n,y:a.y+b.y});}}
  const out={};for(const b of bl)for(const k of b.ks)if(((C[k]||{})[w]||[0])[0])out[k]=+(b.y/b.n).toFixed(3);return out;}
const MET={t1:.7,o2:.2,m2:.08}; // a task already met: as pTask(0), T2O[0], T2M[0]
const orders=[[...Array(10).keys()].map(k=>'q'+k),['l00','l10','l01','l11','l21'],['r0','r1','r2']];
const P={};
for(const o of orders){for(const w of ['t1','o2','m2']){const r=pava(o.slice(1),w);for(const k of o.slice(1))(P[k]=P[k]||{})[w]=r[k];}(P[o[0]]={...MET});}
const SP={};
for(const pre of ['g','k']){for(const o of [['S2a','S2','S1a','S1','S0a','S0'],['C3','C2','C1','C0']]){const r=pava(o.map(k=>pre+k),'t1');for(const k of o)if(r[pre+k]!=null)SP[pre+k]=r[pre+k];}}
console.log('raw counts');for(const k of Object.keys(C).sort())console.log(' ',k.padEnd(6),Object.entries(C[k]).map(([w,r])=>`${w} ${r[0]} ${(r[1]/r[0]).toFixed(3)}`).join(' · '));
console.log('const COLOR_P = '+JSON.stringify(P).replace(/"(\w+)":/g,'$1: ')+';');
console.log('const SUMMON_P = '+JSON.stringify(SP).replace(/"(\w+)":/g,'$1: ')+';');
