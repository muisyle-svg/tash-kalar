const path=require('path'), ROOT=path.resolve(__dirname,'../..'), OUT=process.env.TUNE_OUT||'/tmp/tune'; require('fs').mkdirSync(OUT,{recursive:true});
const SV=require(path.join(ROOT,'assets/solver.js'));const fs=require('fs');
SV.setCards(JSON.parse(fs.readFileSync(path.join(ROOT,'data/cards.json'))));
const T=JSON.parse(fs.readFileSync(path.join(OUT,'turns.json'))), tag=process.argv[2]||'old', W=tag==='old'?{}:JSON.parse(fs.readFileSync(process.argv[3]||path.join(OUT,'W.json')));
const parse=sig=>{const parts=sig.split('|');return {sum:parts.filter(p=>p.startsWith('summon:')).map(p=>p.slice(7)).sort().join('|'),claim:(parts.find(p=>p.startsWith('C:'))||'C:').slice(2)||null}};
const out=[];
for(const x of T){const r=SV.bestMove(x.pos,x.info,{limit:+process.argv[4]||5e5,ms:12000,W});
  const real=x.summ.join('|'), L=r.planList.map(p=>parse(p[0])), b=L[0];
  const rank=L.findIndex(p=>p.claim===x.claim&&p.sum===real);
  out.push({g:x.g,t:x.t,claimOK:b.claim===x.claim,planOK:b.claim===x.claim&&b.sum===real,rank});}
fs.writeFileSync(path.join(OUT,'agree_')+tag+'.json'),JSON.stringify(out));
const n=out.length;console.log(tag,'claim',out.filter(o=>o.claimOK).length+'/'+n,'plan',out.filter(o=>o.planOK).length+'/'+n,'top3',out.filter(o=>o.rank>=0&&o.rank<3).length+'/'+n,'top7',out.filter(o=>o.rank>=0&&o.rank<7).length+'/'+n);
