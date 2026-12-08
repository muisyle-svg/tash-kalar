// Next-turn calibration: what the model expects the opponent to do next turn vs what really happened (see README).
const path=require('path'), ROOT=path.resolve(__dirname,'../..'), OUT=process.env.TUNE_OUT||'/tmp/tune';
// --- cards
{
const SV=require(path.join(ROOT,'assets/solver.js')),cards=require(path.join(ROOT,'data/cards.json'));SV.setCards(cards);
const S=require(path.join(OUT,'samples.json')),CARD=SV._.CARD();
const isLeg=n=>cards.legends.some(l=>l.name===n);
const rows=[];
for(const x of S){ const s=SV._.initState(x.pos), b=s.b;
  let mn=0,mu=0,on=0,ou=0; for(const v of b){ if(v>0){mn++;if(v>1)mu++} else if(v<0){on++;if(v<-1)ou++} }
  const fl=(x.bHand||[]).find(c=>/^Flare/.test(c)); let fu=0; if(fl){const f=cards.flares[+fl.replace(/\D/g,'')-1]; if(f&&(mu-ou>=f.heroic||mn-on>=f.total)) fu=1;}
  const first=x.turn===1;
  const held=(x.bHand||[]).filter(c=>CARD[c]); if(x.bPend&&CARD[x.bPend]) held.push(x.bPend);
  for(const n of held){ rows.push({n,leg:isLeg(n),cost:SV._.readyCost(b,-1,n),y:x.bSumm.includes(n)?1:0,fu,first,turn:x.turn,on}); }
}
const bin=c=>c<=0?'0':c<=1?'1':c<=1.5?'1.5':c<=2?'2':c<=2.5?'2.5':c<=3?'3':c<=4?'4':c<=5?'5':c<=6?'6':'7+';
const PRE={'0':.95,'1':.85,'1.5':.5,'2':.28,'2.5':.16,'3':.07,'4':.02,'5':.02,'6':.02,'7+':.02};
for(const [lab,f] of [['beings, no flare',r=>!r.leg&&!r.fu],['beings, flare usable',r=>!r.leg&&r.fu],['legends, no flare',r=>r.leg&&!r.fu],['legends, flare usable',r=>r.leg&&r.fu]]){
  const g={}; for(const r of rows.filter(f)){const k=bin(r.cost);(g[k]=g[k]||[0,0])[0]++; g[k][1]+=r.y;}
  console.log(lab); for(const k of Object.keys(PRE)) if(g[k]) console.log('  cost',k.padEnd(4),'n',String(g[k][0]).padStart(5),'real',(g[k][1]/g[k][0]).toFixed(3),'old guess',PRE[k]);
}
const ft=rows.filter(r=>r.first); console.log('B first turn: held',ft.length,'summoned',ft.filter(r=>r.y).length,'legends summoned',ft.filter(r=>r.y&&r.leg).length);
for(const t of [1,2,3]){const q=rows.filter(r=>r.turn===t&&r.leg);console.log('turn',t,'legends held',q.length,'summoned',q.filter(r=>r.y).length);}

}
// --- tasks
{
const SV=require(path.join(ROOT,'assets/solver.js')),cards=require(path.join(ROOT,'data/cards.json'));SV.setCards(cards);
const S=require(path.join(OUT,'samples.json'));
const BASE=new Set(['Destruction','Devastation','Heroic Destruction','Heroic Devastation','End of Legends','Red Summoning','Green Summoning','Colored Summoning','Legendary Summoning','Isolation','Rainbow Dominance','Red Legends','Green Legends']);
const g={},byT={};
for(const x of S){ const b=SV._.initState(x.pos).b; let mn=0,mu=0,on=0,ou=0; for(const v of b){ if(v>0){mn++;if(v>1)mu++} else if(v<0){on++;if(v<-1)ou++} }
  const fl=(x.bHand||[]).find(c=>/^Flare/.test(c)); let fu=0; if(fl){const f=cards.flares[+fl.replace(/\D/g,'')-1]; if(f&&(mu-ou>=f.heroic||mn-on>=f.total)) fu=1;}
  for(const t of x.pos.offer){ const isB=BASE.has(t)&&!/Isolation|Rainbow|Red Legends|Green Legends/.test(t); const k=isB?null:SV._.placementsFor(b,-1,t); const y=x.bClaim===t?1:0;
    if(k!=null&&!(BASE.has(t)&&!/Isolation|Rainbow|Red Legends|Green Legends/.test(t))){ const key='k'+k+(fu?' flare':''); (g[key]=g[key]||[0,0])[0]++; g[key][1]+=y; }
    else { const key=t+(k===0?' (met)':'')+(x.turn<=2?' early':''); (byT[key]=byT[key]||[0,0])[0]++; byT[key][1]+=y; } } }
console.log('board tasks by placements needed (old guesses .97 .93 .8 .35(+.3 flare) .04)');for(const k of Object.keys(g).sort()) console.log(' ',k.padEnd(10),g[k][0],(g[k][1]/g[k][0]).toFixed(3));
console.log('tasks judged from summons');for(const k of Object.keys(byT).sort()) console.log(' ',k.padEnd(30),byT[k][0],(byT[k][1]/byT[k][0]).toFixed(3));

}
// --- tasks when summoning
{
const SV=require(path.join(ROOT,'assets/solver.js')),cards=require(path.join(ROOT,'data/cards.json'));SV.setCards(cards);
const S=require(path.join(OUT,'samples.json'));
const BASE=new Set(['Destruction','Devastation','Heroic Destruction','Heroic Devastation','End of Legends','Red Summoning','Green Summoning','Colored Summoning','Legendary Summoning','Isolation','Rainbow Dominance','Red Legends','Green Legends']);
const g={};
for(const x of S){ const b=SV._.initState(x.pos).b; const sum=x.bSumm.length>0?1:0, fl=x.nextB.flare;
  for(const t of x.pos.offer){ const isB=BASE.has(t)&&!/Isolation|Rainbow|Red Legends|Green Legends/.test(t); const k=isB?null:SV._.placementsFor(b,-1,t); if(k!=null) continue;
    const y=x.bClaim===t?1:0; const r=g[t]=g[t]||{s:[0,0],f:[0,0],n:[0,0]}; const key=sum?'s':fl?'f':'n'; r[key][0]++; r[key][1]+=y; } }
for(const t of Object.keys(g).sort()){const r=g[t];console.log(t.padEnd(22),...['s','f','n'].map(k=>k+' '+r[k][0]+' '+(r[k][0]?(r[k][1]/r[k][0]).toFixed(3):'-')));}
const n=S.length;console.log('P(any being summoned)',(S.filter(x=>x.bSumm.length).length/n).toFixed(3),'P(legend)',(S.filter(x=>x.nextB.leg).length/n).toFixed(3));

}
// --- totals
{
const F=require(path.join(OUT,'feat.json')),S=require(path.join(OUT,'samples.json'));
function cal(lab,pred,real){const bins=[0,.02,.05,.1,.2,.35,.5,.7,1.01];console.log(lab);for(let i=0;i<bins.length-1;i++){const r=F.map((x,j)=>[pred(x),real(x,j)]).filter(([p])=>p>=bins[i]&&p<bins[i+1]);if(!r.length)continue;console.log('  ',bins[i].toFixed(2)+'-'+bins[i+1].toFixed(2),'n',String(r.length).padStart(5),'pred',(r.reduce((a,z)=>a+z[0],0)/r.length).toFixed(3),'real',(r.reduce((a,z)=>a+z[1],0)/r.length).toFixed(3));}}
cal('opp legend',x=>x.f.pLeg,x=>x.nextB.leg);
cal('opp being (non-legend)',x=>x.f.pBeing,x=>x.nextB.being-x.nextB.leg>0?1:0);
const tb=[0,.2,.4,.7,1,1.5,9];console.log('opp task points');for(let i=0;i<tb.length-1;i++){const r=F.filter(x=>x.f.eTaskOpp>=tb[i]&&x.f.eTaskOpp<tb[i+1]);if(r.length)console.log('  ',tb[i],'n',r.length,'pred',(r.reduce((a,x)=>a+x.f.eTaskOpp,0)/r.length).toFixed(2),'real',(r.reduce((a,x)=>a+x.nextB.task,0)/r.length).toFixed(2));}
console.log('own task pts next (eTaskMe/.7-ish)');for(let i=0;i<tb.length-1;i++){const r=F.filter(x=>x.nextA&&x.f.eTaskMe>=tb[i]&&x.f.eTaskMe<tb[i+1]);if(r.length)console.log('  ',tb[i],'n',r.length,'pred',(r.reduce((a,x)=>a+x.f.eTaskMe,0)/r.length).toFixed(2),'real',(r.reduce((a,x)=>a+x.nextA.task,0)/r.length).toFixed(2));}
cal('opp flare used (pred = share of possible flares usable)',x=>x.f.pf,x=>x.nextB.flare);
{const S2=S;const r=F.map((x,j)=>{const fl=(S2[j].bHand||[]).find(c=>/^Flare/.test(c));return [x.f.pf,x.nextB.flare,!!fl]});console.log('B held a flare',r.filter(z=>z[2]).length,'of',r.length);}

}