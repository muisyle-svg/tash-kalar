const path=require('path'), ROOT=path.resolve(__dirname,'../..'), OUT=process.env.TUNE_OUT||'/tmp/tune'; require('fs').mkdirSync(OUT,{recursive:true});
const SV=require(path.join(ROOT,'assets/solver.js'));const fs=require('fs');
const S=JSON.parse(fs.readFileSync(path.join(OUT,'samples.json')));SV.setCards(JSON.parse(fs.readFileSync(path.join(ROOT,'data/cards.json'))));
const out=[];let bad=0;
for(const x of S){ try{ const s=SV._.initState(x.pos); const [r]=SV.bestMove(x.pos,x.info,{rate:[{s,claim:null,ovr:{trig:x.trig,draws:x.drew}}]});
  out.push({g:x.g,turn:x.turn,A:x.A,win:x.win,endTrig:x.info.endTrig,oppDeck:x.info.oppDeck,P:r.P,f:r.f.raw,nextB:x.nextB,nextA:x.nextA,turnsLeft:null,lastTurnScore:null}); }catch(e){bad++; if(bad<3)console.error(e.message)} }
fs.writeFileSync(path.join(OUT,'feat.json'),JSON.stringify(out));
const ll=out.reduce((a,x)=>a-Math.log(Math.max(1e-6,x.win?x.P:1-x.P)),0)/out.length, br=out.reduce((a,x)=>a+(x.P-x.win)**2,0)/out.length;
const acc=out.filter(x=>(x.P>.5)===!!x.win).length/out.length;
console.log('n',out.length,'bad',bad,'logloss',ll.toFixed(4),'brier',br.toFixed(4),'acc',acc.toFixed(3));
