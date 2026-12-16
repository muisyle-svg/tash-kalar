// Long-term card value (2026-12-16, Alex: which cards to discard or send back should follow a hierarchy: cheap 2–3 piece
// beings matter early, strong heroic ones later; the card actually discarded is gone for good). For every being or legend
// the mover keeps at the end of a turn: was it summoned on any of the mover's next K own turns? Measured per card and game
// stage (the mover's own turn number), shrunk toward cards of the same kind (legend / rank / pieces in the pattern).
// Prints CARD_LT for solver.js: { card: [stage 0, 1, 2] } = chance of being summoned within the next K own turns if kept.
const path=require('path'),ROOT=path.resolve(__dirname,'../..'),OUT=process.env.TUNE_OUT||'/tmp/tune';
const SV=require(path.join(ROOT,'assets/solver.js')),cards=require(path.join(ROOT,'data/cards.json'));SV.setCards(cards);
const CARD=SV._.CARD();const S=require(path.join(OUT,'samples.json'));const K=+process.env.K||3, SH=+process.env.SHRINK||20;
const stageOf=d=>d==null?1:d>=13?0:d>=8?1:2; // cards left in the mover's deck after the turn (≈ own turns 1–3, 4–7, 8+)
// own turn number of each sample; the mover's later samples in the same game
const own={},byG={};S.forEach((x,i)=>{const k=x.g+'|'+x.A;own[i]=(own[k+'n']=(own[k+'n']||0)+1);(byG[x.g]=byG[x.g]||[]).push(i);});
const pieces=n=>{const p=(cards.decks.flatMap(d=>d.cards).concat(cards.legends)).find(c=>c.name===n);return p?p.pattern.join('').replace(/[^0-9XYp]/g,'').length:0;};
const kindOf=n=>CARD[n].legend?'L':`R${CARD[n].rank}P${Math.min(5,Math.max(2,pieces(n)))}`;
const per={},kind={};const add=(o,k,s,y)=>{const a=(o[k]=o[k]||[[0,0],[0,0],[0,0]]);a[s][0]++;a[s][1]+=y;};
for(const [g,idx] of Object.entries(byG)){
  for(let a=0;a<idx.length;a++){const i=idx[a],x=S[i];const later=[];
    // the opponent's samples after x carry the mover's next-turn summons (bSumm = the next player's summons)
    for(let b=a+1;b<idx.length&&later.length<K;b++){const z=S[idx[b]];if(z.A!==x.A)later.push(z.bSumm||[]);}
    if(later.length<K)continue; // too close to the end of the game to tell
    const s=stageOf(x.pos.deck);
    for(const n of new Set((x.pos.hand||[]).filter(c=>CARD[c]))){const y=later.some(l=>l.includes(n))?1:0;add(per,n,s,y);add(kind,kindOf(n),s,y);}
  }}
const r=(a)=>a[0]?a[1]/a[0]:0;
console.log('by kind (deck 13+ / 8-12 / 0-7 cards left): n, rate');
for(const k of Object.keys(kind).sort())console.log('  ',k.padEnd(8),kind[k].map(a=>`${String(a[0]).padStart(5)} ${r(a).toFixed(3)}`).join('   '));
const out={};for(const n of Object.keys(per).sort()){const kd=kind[kindOf(n)];out[n]=per[n].map((a,s)=>Math.round(1000*(a[1]+SH*r(kd[s]))/(a[0]+SH))/1000);}
const rows=Object.entries(out).sort((a,b)=>b[1][0]-a[1][0]);console.log('per card (shrunk):');for(const [n,v] of rows)console.log('  ',n.padEnd(24),kindOf(n).padEnd(7),v.join('  '),'  n',per[n].map(a=>a[0]).join('/'));
console.log(`const CARD_LT = ${JSON.stringify(out)};`);
// What a summon of each card is worth: task points on the turns it was summoned (split between the cards summoned that turn,
// the same way as the Cards stats' "Task pts"), + 1 for a legend's legendary piece; shrunk toward cards of the same kind.
const pt={},pk={};const addp=(o,k,v)=>{(o[k]=o[k]||[0,0])[0]++;o[k][1]+=v;};
for(const x of S){const cs=(x.bSumm||[]).filter(c=>CARD[c]);if(!cs.length||!x.nextB)continue;const v=(x.nextB.task||0)/cs.length;for(const c of cs){addp(pt,c,v);addp(pk,kindOf(c),v);}}
const PTS={};for(const n of Object.keys(CARD)){const c=pt[n]||[0,0],k=pk[kindOf(n)]||[0,0];const m=k[0]?k[1]/k[0]:.4;PTS[n]=Math.round(100*((c[1]+SH*m)/(c[0]+SH)+(CARD[n].legend?1:0)))/100;}
console.log('task points per summon by kind:',Object.fromEntries(Object.entries(pk).map(([k,a])=>[k,(a[1]/a[0]).toFixed(2)+' n'+a[0]])));
console.log(`const CARD_PTS = ${JSON.stringify(PTS)};`);
