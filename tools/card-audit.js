// Card pattern audit: rebuilds the board before every real summon in data/raw and checks it against each card's pattern
// (any rotation/mirror; S/X/Y square, 1 = your piece, 2 = your upgraded piece). Prints, per card, what was under the being
// and flags misfits, S cards always summoned on your own piece, X cards never on a common, and cells always upgraded.
// Misfits that remain come from summon helpers (War/Frostweave/Possessed/Void Summoner). Run: node tools/card-audit.js
const fs=require('fs'),vm=require('vm'),R=require('path').resolve(__dirname,'..')+'/';
const ctx={console};vm.createContext(ctx);vm.runInContext(fs.readFileSync(R+'assets/derive.js','utf8'),ctx);
const cards=JSON.parse(fs.readFileSync(R+'data/cards.json'));const C={};
for(const d of cards.decks)for(const c of d.cards)C[c.name]={...c,deck:d.name};for(const c of cards.legends)C[c.name]={...c,deck:'Legends'};
const sym=[([x,y])=>[x,y],([x,y])=>[-x,y],([x,y])=>[x,-y],([x,y])=>[-x,-y],([x,y])=>[y,x],([x,y])=>[-y,x],([x,y])=>[y,-x],([x,y])=>[-y,-x]];
function cellsOf(c){const rows=c.pattern||[];let sx=null,sy=null,sch=null;rows.forEach((r,y)=>[...r].forEach((ch,x)=>{if('SXY'.includes(ch)){sx=x;sy=y;sch=ch}}));if(sx==null)return null;
 const cells=[];rows.forEach((r,y)=>[...r].forEach((ch,x)=>{if(ch==='1'||ch==='2')cells.push([x-sx,y-sy,ch])}));return {sch,cells};}
const st={};const S=[];
for(const f of fs.readdirSync(R+'data/raw')){const raw=JSON.parse(fs.readFileSync(R+'data/raw/'+f));const pid=x=>x==null?null:String(x);
 const board=new Map();let lastWS=null;const prevCard={};
 for(const m of raw.moves){if(m[2])continue;for(const [t,vis,a] of m[3]){if(vis!=='t')continue;
  if(t==='cardPlayed'&&a&&C[a.being]){const me=pid(a.player_id);const b={};for(const [k,v] of board)b[k]=(v.p===me?1:-1)*(v.rank+1);
   S.push({f,n:a.being,x:+a.x,y:+a.y,b,ws:lastWS===me,prev:prevCard[me]||null,mid:m[0]});prevCard[me]=a.being;lastWS=a.being==='War Summoner'?me:null;}
  else if(t==='gameStateChange'&&a&&a.active_player&&lastWS&&pid(a.active_player)!==lastWS) lastWS=null;
  ctx.rawBoardApply(board,t,a,pid);}}}
const out={};
for(const s of S){const c=C[s.n],P=cellsOf(c);const r=out[s.n]=out[s.n]||{n:0,fit:0,fitNoWS:0,under:{},deck:c.deck,pat:(c.pattern||[]).join('/'),one:{},bad:[]};r.n++;
 const v=s.b[s.x+','+s.y]||0;const uk=v>0?'own'+v:v<0?'enemy'+(-v):'empty';r.under[uk]=(r.under[uk]||0)+1;
 if(!P){r.fit++;continue}
 let best=null;
 for(const g of sym){let en=0,ok=true;const ranks=[];
  for(const [dx,dy,ch] of P.cells){const [ex,ey]=g([dx,dy]);const w=s.b[(s.x+ex)+','+(s.y+ey)]||0;const need=ch==='2'?2:1;
   if(w>=need){ranks.push(w);continue} if(w<=-need&&s.ws&&en===0){en++;ranks.push(-w);continue} ok=false;break;}
  if(ok){best=ranks;break}}
 if(best){r.fit++;best.forEach((w,i)=>{const k=i;r.one[k]=Math.min(r.one[k]??9,w)})}else {r.bad.push([s.f,s.mid,s.x,s.y,s.prev]);}}

const lines=[];
for(const [n,r] of Object.entries(out).sort()){const c=C[n],P=cellsOf(c);const sch=P?P.sch:'-';
 const flags=[];if(r.fit<r.n)flags.push(`MISFIT ${r.n-r.fit}/${r.n}`);
 const own=Object.entries(r.under).filter(([k])=>k.startsWith('own')).reduce((a,[,v])=>a+v,0);
 if(sch==='S'&&own===r.n&&r.n>=5)flags.push('always on own piece but S');
 if(sch==='X'&&(r.under.own1||0)===0&&r.n>=5)flags.push('X never on a common');
 if(P){P.cells.forEach((cl,i)=>{if(cl[2]==='1'&&r.one[i]>=2&&r.fit>=5)flags.push(`cell ${cl[0]},${cl[1]} always upgraded`)})}
 lines.push(`${n.padEnd(24)} ${c.deck.padEnd(11)} ${sch} ${r.pat.padEnd(26)} n=${String(r.n).padEnd(3)} under=${JSON.stringify(r.under)} ${flags.join('; ')}`);}
console.log(lines.join('\n'));console.log('missing:',Object.keys(C).filter(n=>!out[n]).join(', '));
