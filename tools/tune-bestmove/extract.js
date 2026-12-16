const path=require('path'), ROOT=path.resolve(__dirname,'../..'), OUT=process.env.TUNE_OUT||'/tmp/tune'; require('fs').mkdirSync(OUT,{recursive:true});
// Dump, for every real turn of every full-data game, the position right after it from the mover's side + what they knew + who won.
const http=require('http'),fs=require('fs');const {chromium}=require('playwright');
const root=ROOT;
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p.endsWith('/'))p+='index.html';const f=path.join(root,p);fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);r.end();return}const t={'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json'}[path.extname(f)]||'application/octet-stream';r.writeHead(200,{'Content-Type':t});r.end(d)})}).listen(8765);
(async()=>{const b=await chromium.launch();const pg=await b.newPage();pg.on('pageerror',e=>console.error('ERR',e.message));
await pg.goto('http://localhost:8765/#/stats');await pg.waitForTimeout(3000);
const out=await pg.evaluate(async()=>{
  const res=[];const games=S.games.filter(g=>g.exact&&g.table&&g.winner);
  for(const g of games){
    let steps; try{ steps=await ckSteps(g);}catch(e){continue} if(!steps) continue;
    const starts=[]; for(let j=1;j<steps.length;j++) if(steps[j].p&&(steps[j].turn!==steps[j-1].turn||!steps[j-1].p)) starts.push(j);
    const trigIdx=steps.findIndex(x=>x.desc.some(d=>/end of the game has been triggered/i.test(d.text||'')));
    const trigBy=trigIdx<0?null:((/(\w+) will play the last turn/.exec(steps[trigIdx].desc.map(d=>d.text).join(' '))||[])[1]||steps[trigIdx].p);
    for(let n=1;n<starts.length;n++){
      const j=starts[n], st=steps[j-1], A=st.p||steps[starts[n-1]].p, B=PEOPLE.find(q=>q!==A); if(!A||steps[j].p!==B) continue;
      // end of game status after A's turn
      let trig=false, endTrig=false;
      if(trigIdx>=0&&trigIdx<j){ if(trigIdx>=starts[n-1]) trig=true; else if(trigBy===B) endTrig=true; else continue; }
      const school=fam((steps.school&&steps.school[A])||(g.decks&&g.decks[A])||'Imperial');
      const board={}; for(const [k,v] of st.board) board[k]=(v.p===A?1:-1)*(v.rank+1);
      const hand=st.hand[A]||[], isLeg=c=>S.cards.legends.some(l=>l.name===c), deck=ckCards(school);
      const fl=hand.find(c=>/^Flare/.test(c));
      const legs2=q=>[...st.board.values()].filter(v=>v.p===q&&v.rank===2).length, pend=q=>!!(st.pending&&st.pending[q]);
      const taskPts=q=>st.score&&st.score[q]!=null?st.score[q]-legs2(q)+(pend(q)?2:0):0;
      const pos={board,gateway:st.gateway&&st.board.get(st.gateway)&&st.board.get(st.gateway).p===A?st.gateway:null,hand:hand.filter(c=>deck.includes(c)||isLeg(c)),
        pending:school==='Etherweave'?(st.pending&&st.pending[A])||null:null,frozen:school==='Everfrost'?((st.frozen&&st.frozen[A])||[])[0]||null:null,discard:ckDiscOf(st,A,school),flare:fl?+fl.replace(/\D/g,'')-1:-1,actions:0,first:false,
        offer:(st.tasks||[]).filter(x=>S.cards.tasks.some(k=>k.name===x)),myPoints:taskPts(A),oppPoints:taskPts(B),oppPending:pend(B),lastTurn:false,deck:st.deckLeft&&st.deckLeft[A]!=null?st.deckLeft[A]:null};
      // Everfrost Sentinel downgraded on A's turn: B has 1 less action next turn (solver s.al).
      {let al=0;for(let k=starts[n-1];k<j;k++)for(const d of steps[k].desc||[])if(d.p===A&&/took an action from/.test(d.text||''))al++;if(al)pos.al=al;}
      // info as A knew it: fake a steps view where step j is A's
      const fake=steps.slice(0,j+1); fake.school=steps.school; fake[j]={...steps[j],p:A};
      const info=bmInfo(g,fake,j,false); info.endTrig=endTrig; info.oppDeck=st.deckLeft&&st.deckLeft[B]!=null?st.deckLeft[B]:null;
      const h0=(steps[starts[n-1]-1].hand[A]||[]).filter(c=>deck.includes(c)), drew=pos.hand.filter(c=>deck.includes(c)&&!h0.includes(c)).length;
      const evOf=(k0,k1,q)=>steps.slice(k0,k1).flatMap(x=>x.ev||[]).filter(e=>e.p===q);
      const nb=evOf(j,starts[n+1]??steps.length,B), na=starts[n+1]!=null?evOf(starts[n+1],starts[n+2]??steps.length,A):null;
      const lab=ev=>ev&&{task:ev.filter(e=>e.k==='task').reduce((a,e)=>a+(+((/\((\d+) pt/.exec(e.name)||[])[1]||0)),0),leg:ev.some(e=>e.k==='legend')?1:0,being:ev.filter(e=>e.k==='summon').length,flare:ev.some(e=>e.k==='flare')?1:0};
      res.push({g:g.n,turn:st.turn,A,win:g.winner===A?1:0,trig,pos,info,drew,nextB:lab(nb),nextA:lab(na),
        // what B really held and did next turn (for calibrating the next-turn chances; never shown to the engine)
        bHand:(st.hand[B]||[]).slice(),bPend:(st.pending&&st.pending[B])||null,bSumm:nb.filter(e=>e.k==='summon'||e.k==='legend').map(e=>e.name),bClaim:(nb.find(e=>e.k==='task')||{}).card||null});
    }
  }
  return res;});
fs.writeFileSync(path.join(OUT,'samples.json'),JSON.stringify(out));console.log('samples',out.length,'games',new Set(out.map(x=>x.g)).size);
await b.close();srv.close();})();
