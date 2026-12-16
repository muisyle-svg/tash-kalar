// Real discard actions (2026-12-16): for each legend and flare in hand, was it sent back to the bottom of its deck? Writes
// $TUNE_OUT/returns.json (legends with patternGap of every legend on the board, flares with thresholds and the piece leads)
// and prints return rates by legend, gap and flare thresholds. Used to set RET_LM / RET_FM in solver.js.
const path=require('path'),http=require('http'),fs=require('fs');const {chromium}=require('playwright');const root=path.resolve(__dirname,'../..'),OUT=process.env.TUNE_OUT||'/tmp/tune';
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p.endsWith('/'))p+='index.html';fs.readFile(path.join(root,p),(e,d)=>{if(e){r.writeHead(404);r.end();return}r.writeHead(200,{'Content-Type':p.endsWith('.js')?'text/javascript':p.endsWith('.json')?'application/json':p.endsWith('.css')?'text/css':'text/html'});r.end(d)})}).listen(8794);
(async()=>{const b=await chromium.launch();const pg=await b.newPage();pg.on('pageerror',e=>console.error('ERR',e.message));
await pg.goto('http://localhost:8794/#/stats');await pg.waitForTimeout(4000);await pg.addScriptTag({url:'assets/solver.js'});
const out=await pg.evaluate(async()=>{SV.setCards(S.cards);const rows=[];const legs=S.cards.legends.map(l=>l.name);
  for(const g of S.games.filter(g=>g.exact&&g.table)){let steps;try{steps=await ckSteps(g)}catch(e){continue}if(!steps)continue;
    for(let j=1;j<steps.length;j++){const st=steps[j];
      for(const d of st.desc||[]){ if(d.how!=='discard action'||!/ discarded /.test(d.text||''))continue;
        const p=st.p, pr=steps[j-1];const m=/ discarded (.*?)(?: and put (.*) back at the bottom|$)/.exec(d.text);if(!m)continue;const ret=m[2]||'';
        const bd=new Int8Array(81);let mn=0,on=0,mu=0,ou=0;for(const [k,v] of pr.board){const [x,y]=k.split(',').map(Number);const i=SV._.at(x,y);if(i>=0)bd[i]=(v.p===p?1:-1)*(v.rank+1);if(v.p===p){mn++;if(v.rank)mu++}else{on++;if(v.rank)ou++}}
        const hand=pr.hand[p]||[];
        for(const c of hand){ if(legs.includes(c)){const q=SV._.patternGap(bd,1,c);rows.push({k:'L',g:g.n,t:st.turn,c,gap:q,all:Object.fromEntries(legs.map(n=>[n,SV._.patternGap(bd,1,n)])),hand:hand.filter(x=>legs.includes(x)),fate:ret.includes(c)?'ret':'kept',deck:st.deckLeft?st.deckLeft[p]:null});}
          else if(/^Flare/.test(c)){const n=+c.replace(/\D/g,'');const F=S.cards.flares[n-1];if(!F){rows.push({k:'?',c});continue}rows.push({k:'F',g:g.n,t:st.turn,c,n,h:F.heroic,tot:F.total,du:ou-mu,dn:on-mn,fate:(st.hand[p]||[]).includes(c)?'kept':'ret',deck:st.deckLeft?st.deckLeft[p]:null});}}
      }}}
  return rows;});
fs.writeFileSync(path.join(OUT,'returns.json'),JSON.stringify(out));const tab=(rows,key)=>{const T={};for(const r of rows){const k=key(r);const t=T[k]=T[k]||{ret:0,kept:0};t[r.fate]++}for(const k of Object.keys(T).sort()){const t=T[k];console.log('  ',k.padEnd(24),'n',String(t.ret+t.kept).padStart(4),'returned',(t.ret/(t.ret+t.kept)).toFixed(2))}};const L=out.filter(r=>r.k==='L'),F=out.filter(r=>r.k==='F');console.log('legends');tab(L,r=>r.c);tab(L,r=>'h'+Math.min(3,r.gap.h)+' e+x '+Math.min(3,r.gap.e+r.gap.x));console.log('flares');tab(F,r=>'heroic '+r.h+' total '+r.tot);await b.close();srv.close();})();
