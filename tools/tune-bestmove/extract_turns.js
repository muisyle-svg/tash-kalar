const path=require('path'), ROOT=path.resolve(__dirname,'../..'), OUT=process.env.TUNE_OUT||'/tmp/tune'; require('fs').mkdirSync(OUT,{recursive:true});
// Sample real turns: the start position (as the checker loads it), what the player knew, and what they actually did.
const http=require('http'),fs=require('fs');const {chromium}=require('playwright');
const root=ROOT, N=+process.argv[2]||60;
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p.endsWith('/'))p+='index.html';const f=path.join(root,p);fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);r.end();return}const t={'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json'}[path.extname(f)]||'application/octet-stream';r.writeHead(200,{'Content-Type':t});r.end(d)})}).listen(8765);
(async()=>{const b=await chromium.launch();const pg=await b.newPage();pg.on('pageerror',e=>console.error('ERR',e.message));
await pg.goto('http://localhost:8765/#/stats');await pg.waitForTimeout(3000);
const out=await pg.evaluate(async N=>{
  CK=ckDefault(); let seed=12345;const rnd=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
  const games=S.games.filter(g=>g.exact&&g.table&&g.winner), res=[];
  while(res.length<N){const g=games[Math.floor(rnd()*games.length)];const steps=await ckSteps(g);if(!steps)continue;
    const turns=[...new Set(steps.filter(x=>x.p).map(x=>x.turn))];const t=turns[2+Math.floor(rnd()*(turns.length-3))];if(t==null)continue;
    if(!(await ckLoadGame(g.n,t)))continue;const i=steps.findIndex(x=>x.turn===t&&x.p), p=steps[i].p;
    const ev=steps.filter(x=>x.turn===t&&x.p===p).flatMap(x=>x.ev||[]).filter(e=>e.p===p);
    if(steps.some(x=>x.turn===t&&x.p&&x.p!==p))continue;
    res.push({g:g.n,t,p,pos:ckPos(),info:bmInfo(g,steps,i,false),claim:(ev.find(e=>e.k==='task')||{}).card||null,summ:ev.filter(e=>e.k==='summon'||e.k==='legend').map(e=>e.card||e.name).sort()});}
  return res;},N);
fs.writeFileSync(path.join(OUT,'turns.json'),JSON.stringify(out));console.log(out.length, out.slice(0,3).map(x=>[x.g,x.t,x.claim,x.summ]));
await b.close();srv.close();})();
