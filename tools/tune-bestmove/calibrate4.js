// Legend chances from the board (2026-12-15): what each held legend's closest pattern placement still lacks (SV._.patternGap:
// h = squares needing an upgraded piece, hu = of those, own commons that only need upgrading, ex = empty squares + enemy pieces
// on squares needing a common one) vs how often the player really summoned it. Prints the LG0 / LGF / LG2O / LG2M tables
// for solver.js. Run after extract.js.
const path=require('path'),ROOT=path.resolve(__dirname,'../..'),OUT=process.env.TUNE_OUT||'/tmp/tune';
const SV=require(path.join(ROOT,'assets/solver.js')),cards=require(path.join(ROOT,'data/cards.json'));SV.setCards(cards);
const S=require(path.join(OUT,'samples.json')),CARD=SV._.CARD();
const nxt=(i,d)=>{for(let k=1;k<=d;k++){const a=S[i+k-1],b=S[i+k];if(!b||b.g!==a.g||b.turn!==a.turn+1||b.A===a.A)return null}return S[i+d]};
const cap=(v,m)=>Math.min(v,m), key0=q=>`${cap(q.h,3)}${cap(q.hu,2)}${cap(q.e+q.x,3)}`, key1=q=>`${cap(q.h,3)}${cap(q.e+q.x,3)}`;
const flareOk=(hand,b,sg)=>{const fl=(hand||[]).find(c=>/^Flare/.test(c)); if(!fl) return 0; const f=cards.flares[+fl.replace(/\D/g,'')-1];
  let mn=0,mu=0,on=0,ou=0; for(const v of b){const w=v*sg; if(w>0){mn++;if(w>1)mu++} else if(w<0){on++;if(w<-1)ou++}} return f&&(ou-mu>=f.heroic||on-mn>=f.total)?1:0;}; // usable when the holder is behind by enough
const A0={},AF={},A1={},O2={},M2={}; const add=(o,k,y)=>{(o[k]=o[k]||[0,0])[0]++;o[k][1]+=y;};
for(let i=0;i<S.length;i++){const x=S[i],b=SV._.initState(x.pos).b,x1=nxt(i,1),x2=nxt(i,2),x3=nxt(i,3);
  const fuB=flareOk(x.bHand,b,-1);
  for(const n of (x.bHand||[]).filter(c=>CARD[c]&&CARD[c].legend)){const q=SV._.patternGap(b,-1,n),y=x.bSumm.includes(n)?1:0;
    add(fuB?AF:A0,fuB?key1(q):key0(q),y); add(A1,key1(q),y);
    if(x2) add(O2,key1(q),!y&&x2.bSumm.includes(n)?1:0);}
  if(x3) for(const n of (x.pos.hand||[]).filter(c=>CARD[c]&&CARD[c].legend)){const q=SV._.patternGap(b,1,n),s1=x1.bSumm.includes(n);add(M2,key1(q),!s1&&x3.bSumm.includes(n)?1:0);}
}
// Rates: cells with fewer than 25 cases use the coarser (h, ex) rate; then made non-increasing as more is missing.
const rate=(o,k,coarse)=>{const r=o[k];if(r&&r[0]>=25)return r[1]/r[0];const c=coarse&&coarse[k[0]+k[2]];if(c)return (c[1]+(r?r[1]:0)*0)/c[0];return r?r[1]/Math.max(1,r[0]):0;};
function table(o,three,coarse){const T={};
  for(let h=0;h<=3;h++)for(let u=0;u<=(three?Math.min(h,2):0);u++)for(let e=0;e<=3;e++){const k=three?`${h}${u}${e}`:`${h}${e}`;let v=rate(o,k,coarse);
    if(e>0)v=Math.min(v,T[three?`${h}${u}${e-1}`:`${h}${e-1}`]); if(h>0)v=Math.min(v,T[three?`${h-1}${Math.min(u,h-1)}${e}`:`${h-1}${e}`]); T[k]=Math.round(v*1000)/1000;}
  return T;}
const up=(()=>{let a=0,b=0;for(const k in AF){const r=AF[k],c=A0[k[0]+'0'+k[1]];if(!c||!c[0])continue;a+=r[1];b+=r[0]*c[1]/c[0];}return b?a/b:1;})();console.log('flare uplift',up.toFixed(2));
const AFx={};for(const k of ['00','01','02','03','10','11','12','13','20','21','22','23','30','31','32','33']){const r=AF[k],c=A1[k];AFx[k]=r&&r[0]>=25?r:c?[c[0],Math.min(c[0]*.85,c[1]*up)]:[1,0];}
const LG0=table(A0,true,A1),LGF=table(AFx,false),LG2O=table(O2,false),LG2M=table(M2,false);
const show=(lab,o,T)=>{console.log(lab);for(const k of Object.keys(T))console.log('  ',k,'n',o[k]?o[k][0]:0,'real',o[k]?(o[k][1]/o[k][0]).toFixed(3):'-','table',T[k]);};
show('next turn, no usable flare (h hu ex)',A0,LG0);show('next turn, flare usable (h ex)',AF,LGF);show('opponent, turn after next (h ex)',O2,LG2O);show('own, turn after next (h ex)',M2,LG2M);
console.log('const LG0 = '+JSON.stringify(LG0)+', LGF = '+JSON.stringify(LGF)+', LG2O = '+JSON.stringify(LG2O)+', LG2M = '+JSON.stringify(LG2M)+';');
