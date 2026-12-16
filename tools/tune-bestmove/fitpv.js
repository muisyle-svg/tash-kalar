// Summon previews (2026-12-16): fits PV in solver.js = next-turn task points from the old estimate + the preview features,
// by least squares on the rated real turns. Run after rate.js (feat.json then carries f.raw.pv* and eTask0 / eTaskMe0).
const path=require('path'),OUT=process.env.TUNE_OUT||'/tmp/tune';
const F=require(path.join(OUT,'feat.json')).filter(x=>x.f.pvOT!=null);
function ols(X,y){const k=X[0].length,A=Array.from({length:k},()=>Array(k).fill(0)),b=Array(k).fill(0);for(let i=0;i<X.length;i++)for(let a=0;a<k;a++){b[a]+=X[i][a]*y[i];for(let c=0;c<k;c++)A[a][c]+=X[i][a]*X[i][c]}
  for(let i=0;i<k;i++){let p=i;for(let r=i+1;r<k;r++)if(Math.abs(A[r][i])>Math.abs(A[p][i]))p=r;[A[i],A[p]]=[A[p],A[i]];[b[i],b[p]]=[b[p],b[i]];for(let r=0;r<k;r++)if(r!==i){const f=A[r][i]/A[i][i];for(let c=i;c<k;c++)A[r][c]-=f*A[i][c];b[r]-=f*b[i]}}return b.map((v,i)=>v/A[i][i]);}
function cv(rows,feat,yf){let se=0,st=0;const m=rows.reduce((a,r)=>a+yf(r),0)/rows.length;for(const fold of [0,1]){const tr=rows.filter(r=>r.g%2!==fold),te=rows.filter(r=>r.g%2===fold),w=ols(tr.map(r=>[1,...feat(r)]),tr.map(yf));
  for(const r of te){const p=[1,...feat(r)].reduce((a,x,i)=>a+x*w[i],0);se+=(yf(r)-p)**2;st+=(yf(r)-m)**2}}return (1-se/st).toFixed(4);}
const O=r=>[r.f.eTask0,r.f.pvOT,r.f.pvOE,r.f.pvOK], M=r=>[r.f.eTaskMe0,r.f.pvT,r.f.pvK,r.f.pvL], yO=r=>r.nextB.task, yM=r=>r.nextA.task, FA=F.filter(r=>r.nextA);
console.log('rows',F.length,'opponent R2 old',cv(F,r=>[r.f.eTask0],yO),'with previews',cv(F,O,yO),'| you R2 old',cv(FA,r=>[r.f.eTaskMe0],yM),'with previews',cv(FA,M,yM));
const r3=v=>Math.round(v*1000)/1000;
console.log(`const PV = { o: ${JSON.stringify(ols(F.map(r=>[1,...O(r)]),F.map(yO)).map(r3))}, m: ${JSON.stringify(ols(FA.map(r=>[1,...M(r)]),FA.map(yM)).map(r3))} };`);
