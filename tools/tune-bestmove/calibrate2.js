// Two-turn calibration: how often a set-up (task placements needed, legend/being pattern cost) turns into points on each side's
// first and second turn from now. The tables T2O, T2M, T2C, L2O, L2M in solver.js come from this (see README).
const path=require('path'),ROOT=path.resolve(__dirname,'../..'),OUT=process.env.TUNE_OUT||'/tmp/tune';
const SV=require(path.join(ROOT,'assets/solver.js')),cards=require(path.join(ROOT,'data/cards.json'));SV.setCards(cards);
const S=require(path.join(OUT,'samples.json')),CARD=SV._.CARD();
const BASE=new Set(['Destruction','Devastation','Heroic Destruction','Heroic Devastation','End of Legends','Red Summoning','Green Summoning','Colored Summoning','Legendary Summoning','Isolation','Rainbow Dominance','Red Legends','Green Legends']);
const isB=t=>BASE.has(t)&&!/Isolation|Rainbow|Red Legends|Green Legends/.test(t);
const nxt=(i,d)=>{for(let k=1;k<=d;k++){const a=S[i+k-1],b=S[i+k];if(!b||b.g!==a.g||b.turn!==a.turn+1||b.A===a.A)return null}return S[i+d]};
const T={B:{},A:{}},L={B:{},A:{}},TB={B:{},A:{}};
const add=(o,k,v)=>{(o[k]=o[k]||[0,0,0,0])[0]++;o[k][1]+=v[0];o[k][2]+=v[1];o[k][3]+=v[2]||0};
for(let i=0;i<S.length;i++){const x=S[i],x1=nxt(i,1),x2=nxt(i,2),x3=nxt(i,3); if(!x2)continue;
  const b=SV._.initState(x.pos).b;
  for(const t of x.pos.offer){ if(isB(t))continue; 
    const kB=SV._.placementsFor(b,-1,t,8); if(kB!=null){ const c1=x.bClaim===t, gone=c1||x1.bClaim===t, c2=!gone&&x2.bClaim===t; add(T.B,'k'+kB,[c1?1:0,c2?1:0,(!c1&&!(x1.bClaim===t))?1:0]); }
    if(x3){const kA=SV._.placementsFor(b,1,t,8); if(kA!=null){ const c1=x1.bClaim===t, gone=x.bClaim===t||c1||x2.bClaim===t, c2=!gone&&x3.bClaim===t; add(T.A,'k'+kA,[c1?1:0,c2?1:0,(!gone)?1:0]); }}
  }
  const bin=c=>c<=0?'0':c<=1?'1':c<=1.5?'1.5':c<=2?'2':c<=2.5?'2.5':c<=3?'3':c<=4?'4':c<=5?'5':c<=6?'6':c<=8?'7-8':'9';
  for(const n of (x.bHand||[]).filter(c=>CARD[c])){ const leg=!!CARD[n].legend, c=SV._.readyCost(b,-1,n), s1=x.bSumm.includes(n), s2=!s1&&x2.bSumm.includes(n); add(L.B,(leg?'L ':'B ')+bin(c),[s1?1:0,s2?1:0]); }
  if(x3) for(const n of (x.pos.hand||[]).filter(c=>CARD[c])){ const leg=!!CARD[n].legend, c=SV._.readyCost(b,1,n), s1=x1.bSumm.includes(n), s2=!s1&&x3.bSumm.includes(n); add(L.A,(leg?'L ':'B ')+bin(c),[s1?1:0,s2?1:0]); }
}
const show=(lab,o)=>{console.log(lab);for(const k of Object.keys(o).sort()){const r=o[k];console.log('  ',k.padEnd(7),'n',String(r[0]).padStart(5),'t1',(r[1]/r[0]).toFixed(3),'t2',(r[2]/r[0]).toFixed(3),'within2',((r[1]+r[2])/r[0]).toFixed(3))}};
show('board tasks, opponent (B moves next)',T.B);show('board tasks, mover A (A moves after B)',T.A);show('cards held, B',L.B);show('cards held, A (own hand)',L.A);
{const C={B:[0,0,0],A:[0,0,0]};for(let i=0;i<S.length;i++){const x=S[i],x1=nxt(i,1),x2=nxt(i,2),x3=nxt(i,3);if(!x3)continue;for(const t of x.pos.offer){if(!isB(t))continue;C.B[0]++;C.B[1]+=x.bClaim===t?1:0;C.B[2]+=(x.bClaim!==t&&x1.bClaim!==t&&x2.bClaim===t)?1:0;C.A[0]++;C.A[1]+=x1.bClaim===t?1:0;C.A[2]+=(x.bClaim!==t&&x1.bClaim!==t&&x2.bClaim!==t&&x3.bClaim===t)?1:0;}}
console.log('condition tasks',JSON.stringify(C),(C.B[2]/C.B[0]).toFixed(3),(C.A[2]/C.A[0]).toFixed(3));}
