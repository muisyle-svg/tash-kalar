// Your OWN next turn (2026-12-16, Alex: a set-up you leave is only worth what survives the opponent's turn in between).
// For every card the mover keeps at the end of the turn: did they summon it on their next turn (after the opponent moved)?
// Beings by pattern cost (ready ones split by how many places they could be summoned from), legends by what the pattern
// lacks (patternGap). Prints OWN_B / OWN_L for solver.js; also how often a ready card is still ready after the opponent's turn.
const path=require('path'),ROOT=path.resolve(__dirname,'../..'),OUT=process.env.TUNE_OUT||'/tmp/tune';
const SV=require(path.join(ROOT,'assets/solver.js')),cards=require(path.join(ROOT,'data/cards.json'));SV.setCards(cards);
const {initState,spotCount,readyCost,patternGap}=SV._;const CARD=SV._.CARD();const S=require(path.join(OUT,'samples.json'));
const nxt=i=>{const a=S[i],b=S[i+1];return b&&b.g===a.g&&b.turn===a.turn+1&&b.A!==a.A?b:null};
const qBin=c=>c<=0?0:c<=1?1:c<=1.5?2:c<=2?3:c<=2.5?4:c<=3?5:c<=4?6:c<=5?7:c<=6?8:9, sBin=n=>n<=1?0:n<=3?1:2;
const B={},L={},sv={},B1={};const nBin=n=>n<=1?0:n<=3?1:n<=7?2:3;const add=(o,k,y)=>{(o[k]=o[k]||[0,0])[0]++;o[k][1]+=y};
for(let i=0;i<S.length;i++){const x=S[i],x1=nxt(i);if(!x1)continue;const b=initState(x.pos).b,b1=Int8Array.from(initState(x1.pos).b,v=>-v);
  for(const n of (x.pos.hand||[]).filter(c=>CARD[c])){const y=x1.bSumm.includes(n)?1:0;
    if(CARD[n].legend){const q=patternGap(b,1,n);add(L,`${Math.min(q.h,3)}${Math.min(q.e+q.x,3)}`,y);}
    else{const c=readyCost(b,1,n),k=qBin(c);add(B,k?String(k):'0s'+sBin(spotCount(b,1,n)[0]),y);if(c===1)add(B1,String(nBin(spotCount(b,1,n)[1])),y);}
    const r0=spotCount(b,1,n)[0];if(r0)add(sv,(CARD[n].legend?'legend':'being')+' spots '+['1','2-3','4+'][sBin(r0)],spotCount(b1,1,n)[0]?1:0);}}
const show=(lab,o)=>{console.log(lab);for(const k of Object.keys(o).sort())console.log('  ',k.padEnd(22),String(o[k][0]).padStart(5),(o[k][1]/o[k][0]).toFixed(3));};
show('ready at the end of your turn → still ready after the opponent\'s turn',sv);show('own beings: summoned on your next turn',B);show('own legends (h ex): summoned on your next turn',L);
const r=o=>k=>o[k]?Math.round(1000*o[k][1]/o[k][0])/1000:0;
// non-increasing in cost / gap
// cost bins with too few cases (< 25) take the mean of the nearest measured bins on each side (0 past the last one)
const has=k=>B[k]&&B[k][0]>=25, cb=[1,2,3,4,5,6,7,8,9].map(k=>{if(has(String(k)))return r(B)(String(k));let lo=k-1,hi=k+1;while(lo>=1&&!has(String(lo)))lo--;while(hi<=9&&!has(String(hi)))hi++;
  const a=lo>=1?r(B)(String(lo)):r(B)('0s1'),c=hi<=9?r(B)(String(hi)):0;return hi<=9?Math.round(500*(a+c))/1000:0;});
const ob=[r(B)('0s0'),r(B)('0s1'),r(B)('0s2'),...cb];for(let i=4;i<ob.length;i++)ob[i]=Math.min(ob[i],ob[i-1]);
const ol={};for(let h=0;h<=3;h++)for(let e=0;e<=3;e++){let v=L[`${h}${e}`]&&L[`${h}${e}`][0]>=25?r(L)(`${h}${e}`):0;if(e)v=Math.min(v,ol[`${h}${e-1}`]);if(h)v=Math.min(v,ol[`${h-1}${e}`]);ol[`${h}${e}`]=v;}
// one placement short (cost 1), by how many placements would complete it (1 / 2–3 / 4–7 / 8+): edges and blocking leave fewer
show('own beings one placement short, by places it could then be summoned from (1 / 2-3 / 4-7 / 8+)',B1);
console.log(`const OWN_B = ${JSON.stringify(ob)}, OWN_L = ${JSON.stringify(ol)}, OWN_B1 = ${JSON.stringify([0,1,2,3].map(k=>r(B1)(String(k))))};`);
