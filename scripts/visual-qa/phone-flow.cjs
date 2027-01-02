// Every screen in the browser of a phone: walks tabs, cards, pages and dialogs by taps and tells what a player cannot reach.
const {inspectReach,relationsFlow}=require('./relations-flow.cjs');
const phoneSizes=[[390,844],[390,650],[360,640],[844,390],[667,375],[640,360]];
const pans='.map-pan,.galaxy-space,.orbital-host,.economy-flow,.spatial-map-stage,.orbital-viewport,.planet-diorama-canvas';
// `list` holds what a player chooses from; `from` shows it and `detail` is the tab about the choice. `need` are the actions that must be in reach.
const phoneScreens=[
 {view:'login',route:'universe',need:['Entrar','Criar uma conta independente','Criar conta e império','Já tenho conta']},
 {view:'shell',route:'development',need:[/^Registros/,'Ajuda','Planeta atual','Sair da conta',...['Visão geral','Instalações','Produção','Defesas','Pesquisa','Estaleiro','Frotas','Galáxia','Colônias','Diplomacia','Mercado']]},
 {view:'overview',route:'universe',need:['Instalações','Pesquisa','Estaleiro','Exploração']},
 {view:'planet',route:'planet',need:['Planeta','Dados e instalações','Operações']},
 {view:'installations',route:'development',list:'.installation-strip button',from:['Instalações','Lista'],detail:'Ampliação',need:[/^Construir|^Ampliar/,/^Demolir/,/^Acolher/]},
 {view:'production',route:'economy',list:'.economy-node',from:['Cadeia'],detail:'Detalhe',need:[/^Gerenciar planeta/,'Ampliar em Instalações']},
 {view:'defense',route:'defenses',list:'.installation-strip button',from:['Construir','Catálogo'],detail:'Detalhe e construção',read:[/energia livre$/],need:[/^Construir|^Fabricar|^Produzir/]},
 {view:'research',route:'research',list:'.research-node',from:['Árvore'],detail:'Pesquisa e plano',groups:'.universe-tabs button',most:4,need:[/^Pesquisar|^Iniciar/]},
 {view:'shipyard',route:'shipyard',list:'.naval-catalog .ship-card',from:['Modelos'],detail:'Montagem',need:['Construir nave',/^Comparar/]},
 {view:'fleets',route:'fleets',list:'.fleet-list .ship-card',from:['Operações'],fresh:['Nova missão'],need:['Recolher frota','Nova missão|Planejar missão']},
 {view:'missions',route:'fleets?plan=1',fresh:['Construir minha primeira nave','Calcular missão'],need:[/^Escolher destino/,/^Revisar missão/,'Calcular missão',/^Confirmar envio/]},
 {view:'first-mission',route:'fleets?plan=1',read:[/^Construa uma Horizon e aguarde a montagem/],need:['Construir minha primeira nave','Calcular missão',/^Confirmar envio/]},
 {view:'galaxy',route:'galaxy',need:['Abrir sistema',/^Planejar missão/,'Requisitos|Ver requisitos de colonização']},
 {view:'colonies',route:'overview',need:[]},
 {view:'diplomacy',route:'relations',need:[]},{view:'market',route:'relations?tab=market',need:[]},{view:'reports',route:'relations?tab=reports',need:[]},
 {view:'stellar',route:'stellar',fresh:['Reservar estrela'],need:[/^Revisar custódia/]},
];
// The fields of step 2 of "Planejar missão" for each mission of the list, besides the four that every mission has.
const missionFields={MOVE:[],REINFORCE:[],SURVEY:[],COLONIZE:['Índice'],TRANSPORT:['Recurso','Quantidade'],RECON:['Unidade estelar alvo'],ESPIONAGE:['Unidade estelar alvo','Inspecionar Inteligência →'],ATTACK:['Doutrina de ataque','Perfil de armamento','Unidade estelar alvo','Subsistema','Consultar relações e guerra →'],EXPEDITION:[],STELLAR_DELIVERY:['Recurso','Quantidade','Projeto de destino','Projeto, fabricação e manifesto →']};
// Who plays: an empire with everything, one that is short of everything, and an account of the first minute without orders. The value is the shared data under it.
const phoneStates={populated:'populated',poor:'populated',new:'empty',visited:'populated'};
// What a state shows on one screen alone: three Stargraves in the orbit, of empires with the widest names, also on the lowest phone.
const phoneOnly={visited:{view:'overview',sizes:[...phoneSizes,[320,568]]}};
/** States that the shared data has not: names of 24 letters that differ at the end, a proposal under protection, high costs, a battle, the news of a return. */
function phoneData(source,view,who='populated'){
 const f=structuredClone(source),{universe:u,state}=f,now=state.observed_at;
 if(who==='new')return f;
 const [,a,b,c]=u.players;a.name='comandante_galactico_01';b.name='comandante_galactico_02';c.name='comandante_galactico_03';
 a.relation={status:'war',proposal:a.id,proposal_status:'neutral'};a.protected_until=now+560000;b.protected_until=now+560000;b.relation={status:'neutral',proposal:b.id};c.relation={status:'war',proposal:null};
 u.battles=[0,1].map(i=>({kind:'fleet',planet_id:state.active_planet.id,planet_name:'STAGED BATTLE',coordinates:[1,0,0],at:now-600-i,outcome:i?'defender':'attacker',attacker:c.id,defender:u.empire_id,attacker_name:c.name,defender_name:u.name,defenses_before:[],defenses_after:[],loot:{raw_ore:12345,refined_alloy:23456},ammunition_after:{},attacking_fleet_before:[{id:'s1',type:'dominion_hull',hp:9000,class:'dreadnought'}],attacking_fleet_after:[{id:'s1',type:'dominion_hull',hp:4200.5,class:'dreadnought'}],defending_fleet_before:[],defending_fleet_after:[]}));
 // Every reason against an order at once, with the real costs. The stocks still pay the small offer of the market.
 if(who==='poor'){for(const key of Object.keys(state.stocks))state.stocks[key]=40;Object.assign(state.capacities,{construction_slots_available:0,energy_generation:state.capacities.energy_consumption});state.population.available=0;}
 else for(const quote of u.buildings)if(quote.id==='manufacturing'||quote.id==='ore_extractor'&&view!=='shell')for(const key of Object.keys(quote.cost))quote.cost[key]=48217.4;
 if(view==='shell'&&who!=='poor'){state.construction=[];state.capacities.construction_slots_available=1;}
 // A Stargrave moves only to another planet of its owner.
 if(view==='stellar'){const {id,x,y,planet_index:index}=state.planets[1];u.players[0].planets.push({id,x,y,index,home:false});}
 // The longest line in the list of planets: a long name with long coordinates.
 if(view==='missions')Object.assign(a.planets[0],{x:-100,y:-100,index:12});
 // A Stargrave of another empire over a known planet, and an answer to "Calcular missão" with all that it may bring.
 if(view==='missions'){
  const known=value=>({status:'CONFIRMED',value}),planet_id=a.planets[0].id,unit='84000000-0000-4000-8000-000000000009',report={...u.intelligence[0],id:'intel-stellar',planet_id,planet_name:a.name,quality:3};
  f.stellar.contacts=[{id:unit,planet_id,system_id:'81000000-0000-4000-8000-000000000001',owner_id:a.id,state:'operational'}];
  u.intelligence.unshift({...report,scope:'stellar',stellar_units:known({[unit]:{state:'operational',hp:90000,shield:40000,subsystems:{containment:1,shielding:1,control:1,propulsion:1,weapons:1}}})});
  f.preview=mission=>({eta_seconds:1234.5,fuel_id:'ion_fuel',launch_fuel:82.4,cargo_capacity:1200,origin:[state.system.x,state.system.y],destination:[1,0],departure_at:now,arrival_at:now+1234,return_at:['MOVE','REINFORCE','COLONIZE'].includes(mission)?null:now+2468,threat:{status:'OUTDATED',message:'Observação histórica; reforços podem ter chegado desde a coleta.',at:now-60,expires_at:now-1,ships:known({scout_hull:12,vanguard_hull:4,dominion_hull:1}),defenses:known({point_defense:8,planetary_shield:1,orbital_platform:3})}});
 }
 if(who==='visited')f.stellar.contacts=[a,b,c].map((owner,i)=>{owner.name=(i?'m':'w').repeat(23)+'mmw'[i];return {id:`84000000-0000-4000-8000-00000000001${i}`,planet_id:state.active_planet.id,system_id:'81000000-0000-4000-8000-000000000001',owner_id:owner.id,state:'operational'};});
 if(view==='fleets')strandedFleets(f);
 if(view==='first-mission'){state.ships=[];state.fleets=[];}
 state.notices=[...state.notices??[],'STAGED NOTICE: a produção de Combustível de fusão parou porque o armazém está cheio.'];
 return f;
}
/** One arrived fleet for each kind of advice about the way home, far from its origin and without the fuel for it. */
function strandedFleets({state,universe:u}){
 const at=state.system,home=state.active_planet.id,far=state.planets.at(-1),berth=state.planets.find(p=>p.x===3),[scout]=state.ships;
 for(const planet of state.planets)planet.stocks={...state.stocks};
 const add=(id,x,y,fuel_reserve,ships=1,more={})=>{
  const ids=Array.from({length:ships},(_,i)=>`8${id}000000-0000-4000-8000-${String(i).padStart(12,'0')}`);
  state.ships.push(...ids.map(id=>({...scout,id,ready_at:0})));
  state.fleets.push({...state.fleets[0],id:`7${id}000000-0000-4000-8000-000000000000`,ship_ids:ids,status:'ARRIVED',mission:'MOVE',operation:'MOVE',origin_planet_id:home,x,y,destination_x:x,destination_y:y,fuel_reserve,eta:0,...more});return ids;
 };
 // The planet farthest away sends many ships, and has too little fuel for them: the longest text.
 far.stocks.ion_fuel=1234.5;add(1,-80,-95,0);
 // The fleet of the shared data already returns. A second one on its way comes next to it: two cards with a bar on one page.
 Object.assign(state.fleets[0],{status:'TRANSIT',operation:'RETURN',eta:900});add(6,at.x,at.y,900,1,{status:'TRANSIT',destination_x:-9,destination_y:8,eta:4000});
 // It reaches a planet by itself; two that reach one together; one that waits for another; one that nothing helps; one on a planet that cannot pay; one at its origin.
 add(2,2,1,10);add(3,5,-2,0);add(4,5,-2,900);add(5,-9,8,0);add(7,60,70,18000,45);
 berth.stocks.ion_fuel=12.5;u.defenses.ships.push(...[...add(8,berth.x,berth.y,0),...add(9,at.x,at.y,0)].map(id=>({id,hull_id:scout.hull_id,hp:100})));
}
/** The first words of each kind of advice. */
const adviceKinds=[/^Selecione .+ em Planeta atual/,/^Reposicione \d+/,/^A partida gasta .+ faltam /,/^Se faltarem naves em .+, reforce antes/,/^Depois reforce/,/^O combustível dá/,/^Reforce .+ frotas juntas/,/^Espere/,/^Nenhuma frota/,/^Uma colônia em outro sistema/,/^Reforçar .+ faltam /,/^A nova missão usa/];
/** Runs in the browser: what of a refused return is covered, cut or only in the full screen. */
function strandedPanel(){
 const panel=document.querySelector('.fleet-inspector'),why=panel?.querySelector('.fleet-actions>p');if(!why?.checkVisibility()||document.querySelector('dialog[open]'))return {problems:[],steps:[]};
 const problems=[],heading=panel.querySelector('.px-building-heading .eyebrow'),area=panel.querySelector('.page-items').getBoundingClientRect(),shown=[...panel.querySelectorAll('[data-page-title=Volta]')].filter(el=>el.checkVisibility());
 for(const [name,el]of [['refusal',why],['route',panel.querySelector('.fleet-route')],...shown.map(el=>['advice',el]),...[...panel.querySelectorAll('.fleet-actions>:is(a,button)')].map(el=>[el.textContent,el])]){
  const box=el?.getBoundingClientRect();if(!box||box.width<1||box.height<1){problems.push(`not shown: ${name}`);continue;}
  let free=0;for(let y=1;y<6;y++)for(let x=1;x<10;x++){const top=document.elementFromPoint(box.left+box.width*x/10,box.top+box.height*y/6);if(top&&(top===el||el.contains(top)))free++;}
  if(free<45)problems.push(`${Math.round(100-free/.45)}% covered: ${name}`);
  if(el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1)problems.push(`text is cut: ${name}`);
 }
 if(!heading.checkVisibility())problems.push('no heading, not even for a screen reader');
 if(heading.textContent.startsWith('EM VIAGEM')&&innerWidth<=700&&innerHeight>760&&heading.getBoundingClientRect().width<100)problems.push('not shown: the state and the number of ships');
 for(const el of shown)if(el.getBoundingClientRect().bottom>area.bottom+1)problems.push('the advice is higher than its page');
 if([...panel.querySelectorAll('.page-item')].some(el=>el.checkVisibility()&&el.querySelector(':scope>button')&&el.querySelector('[data-page-title=Volta]')))problems.push('only in the full screen: the advice');
 return {problems,steps:shown.map(el=>el.textContent)};
}
/** Runs in the browser: whether a line about the orbit says so in sight and keeps its text in its box. Only the names at its end may be cut. */
function orbitLines(){
 const problems=[],lines=document.querySelector('dialog[open]')?[]:[...document.querySelectorAll('.strategy-orbit')].filter(el=>el.checkVisibility());
 for(const el of lines){
  const box=el.getBoundingClientRect(),walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),range=document.createRange();let words=0;
  for(let node;(node=walker.nextNode());)for(const {0:word,index}of node.data.matchAll(/na(?= sua)|sua|órbita/g)){range.setStart(node,index);range.setEnd(node,index+word.length);const r=range.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);if(hit&&!hit.closest('button,a')&&r.left>=box.left&&r.right<=box.right+1&&r.top>=box.top-1&&r.bottom<=box.bottom+1)words++;}
  if(words!==3)problems.push('cannot be read: na sua órbita');
  if(getComputedStyle(el).overflowX==='visible'&&el.scrollWidth>el.clientWidth+1)problems.push('the name of an empire leaves its box');
 }
 return {problems,shown:lines.length};
}
/** The last visit as the browser keeps it, without the staged notice: every screen then carries the button with the news. */
function phoneVisit({universe,state}){
 return ['starz.last-visit.v1.'+universe.empire_id,JSON.stringify({at:state.observed_at-3600,planet:state.active_planet.id,stocks:{},levels:state.empire_levels,districts:state.districts,fleets:{},ships:{},notices:state.notices.slice(0,-1),unlocks:state.unlocked_content})];
}

/** Runs in the browser: the choices of a list that breaks them into lines, and whose lines do not fit in the closed list. The others are measured in one line. */
function wrappedLists(){
 const wraps=[],cut=[];
 for(const el of document.querySelectorAll('select')){
  const s=getComputedStyle(el);if(!el.checkVisibility()||!s.whiteSpace.startsWith('normal'))continue;
  const name=[...el.labels[0]?.childNodes??[]].filter(n=>n.nodeType===3).map(n=>n.data).join('').trim(),copy=document.createElement('div');wraps.push(name);
  // The arrow of the list takes 16 px.
  copy.style.cssText=`position:fixed;visibility:hidden;font:${s.font};letter-spacing:${s.letterSpacing};line-height:${s.lineHeight};overflow-wrap:${s.overflowWrap};width:${el.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)-16}px`;el.parentElement.append(copy);
  for(const option of el.options){copy.textContent=option.text;if(copy.offsetHeight>el.clientHeight+1)cut.push(`option "${option.text}" does not fit in ${name}`);}
  copy.remove();
 }
 return {wraps,cut};
}
// The longest answer of the server to an order for ships (`elsewhere` in starz/persistent/service.py).
const longRefusal='STAGED: Há naves neste sistema fora dos seus planetas e sem reserva para retornar à origem. Traga de um planeta seu em outro sistema uma frota com o mesmo motor e combustível e com reserva para todas as naves. Depois, com aquele planeta selecionado, mande todas juntas reforçar um planeta seu deste sistema.';

async function phoneFlow(page,{view,who='populated',onPage,refuse}){
 const screen=phoneScreens.find(s=>s.view===view),read=[],found=[],small=[],walked=[],advice=new Set(),seen=new Set(),known=new Set();let screens=0,orbit=0,near=new Set();
 // The clock of the page stands still and moves by hand: the 3D scenes draw only the frames that a step needs.
 const pause=async(ms=40)=>{await page.clock.runFor(ms);await page.waitForTimeout(16);await page.clock.runFor(40);};
 // The answer to an order comes later on a busy machine.
 const answered=async()=>{for(let n=0;n<40&&!await page.locator('.toast').count();n++){await page.waitForTimeout(50);await pause();}};
 const look=async (where,part)=>{
  // The frame of the game was never fitted to 320 px: there only the screen itself is looked at, or the window over it.
  if(page.viewportSize().width<360&&!await page.locator('dialog[open]').count())part??='.strategy-command';
  const inspect=async()=>{const r=await page.evaluate(inspectReach,{whole:true,pans,part}),lists=await page.evaluate(wrappedLists);return {...r,problems:r.problems.filter(p=>!/^text "(\d )?Stargraves? na sua órbita.*: (ellipsis|cut by .*strategy-orbit)$/.test(p)&&!(p.startsWith('option "')&&lists.wraps.some(name=>p.endsWith(` does not fit in ${name}`)))).concat(lists.cut)};};screens++;let r=await inspect();
  // The pages are measured again after a change; only what stays is a problem.
  for(let n=0;n<4&&[...r.problems,...r.small].some(p=>!known.has(p));n++){await page.waitForTimeout(n*80);await pause(200);r=await inspect();}
  for(const p of [...r.problems,...r.small])known.add(p);
  found.push(...r.problems.map(p=>`${where} · ${p}`));small.push(...r.small.map(p=>`${where} · ${p}`));for(const c of r.controls)if(c.ok){seen.add(c.name);near.add(c.name);}read.push(...r.texts);
  if(view==='fleets'){const panel=await page.evaluate(strandedPanel);found.push(...panel.problems.map(p=>`${where} · ${p}`));for(const step of panel.steps)advice.add(step);}
  if(who==='visited'){const lines=await page.evaluate(orbitLines);orbit+=lines.shown;found.push(...lines.problems.map(p=>`${where} · ${p}`));}
  if(onPage)await onPage(where);
 };
 const press=async(at,where)=>{
  if(!await at.count()||await at.first().isDisabled())return false;
  // A busy machine takes longer for a tap; what covers the button is there at each try.
  for(let n=0;n<3;n++)try{await at.first().tap({timeout:4000});await pause();return true;}catch{await pause(200);}
  {const name=await at.first().evaluate(el=>(el.getAttribute('aria-label')??el.textContent).trim().slice(0,60)).catch(()=>'gone');found.push(`${where} · cannot be tapped: ${name}`);return false;}
 };
 // What the walk cannot do without: when it is missing, the rest of the walk would pass over it.
 const must=async(at,where,name)=>{if(await at.count())return press(at,where);found.push(`${where} · not in reach: ${name}`);return false;};
 const scope=async()=>await page.locator('dialog[open]').count()?page.locator('dialog[open]').last():page.locator('#app');
 const button=(area,name)=>area.getByRole('button',{name,exact:typeof name==='string'}).filter({visible:true});
 const tab=name=>page.locator('.px-page').getByRole('tab',{name,exact:typeof name==='string'}).filter({visible:true});
 const close=async where=>{const before=await page.locator('dialog[open]').count();await press(button(await scope(),'Fechar'),where);if(await page.locator('dialog[open]').count()===before)await page.keyboard.press('Escape');await pause();};
 /** Every page of every deck in view; a part too large for its page is opened in the full screen. */
 const pages=async(where,depth=0)=>{
  // The question before a demolition takes the place of its button: it needs its own look.
  const sheet=async at=>{await look(at);const area=await scope(),ask=button(area,'Demolir um nível');if(await ask.count()&&await press(ask,at)){await look(`${at} · demolir`);await press(button(area,'Cancelar'),`${at} · demolir`);}};
  await sheet(where);const area=await scope(),opened=new Set();
  const large=async at=>{for(const open of await button(area,/em tela cheia/).all()){const id=`${at}/${await open.textContent()}`;if(depth>1||opened.has(id)||!await open.isVisible())continue;opened.add(id);if(await press(open,at)){await pages(`${at} · tela cheia`,depth+1);await close(at);}}};
  await large(where);
  for(const nav of await area.locator('.content-pages > nav').filter({visible:true}).all()){
   if(!await nav.isVisible())continue;
   const next=nav.locator('[data-qa-next]'),back=nav.locator('[data-qa-previous]');
   for(let n=0;n<30&&await back.isVisible()&&await press(back,where);n++);
   for(let n=2;n<=30&&await next.isVisible()&&await press(next,where);n++){await sheet(`${where} p${n}`);await large(`${where} p${n}`);}
   for(let n=0;n<30&&await back.isVisible()&&await press(back,where);n++);
  }
 };
 /** Every tab, also the ones that a tab brings. */
 const tabs=async(where,done=[])=>{
  const lists=(await scope()).getByRole('tablist').filter({visible:true});let list;
  for(const l of await lists.all()){const name=await l.getAttribute('aria-label');if(!done.includes(name)){list=[l,name];break;}}
  if(!list)return pages(where);
  const names=await list[0].getByRole('tab').allTextContents();
  for(const name of names){const here=page.locator(`[role=tablist][aria-label="${list[1]}"]`).filter({visible:true}).getByRole('tab',{name,exact:true});if(await press(here,where))await tabs(where?`${where} > ${name}`:name,[...done,list[1]]);}
  await press(page.locator(`[role=tablist][aria-label="${list[1]}"]`).filter({visible:true}).getByRole('tab').first(),where);
 };
 const show=async()=>{for(const name of screen.from??[])if(!await page.locator(screen.list).first().isVisible().catch(()=>false)||name===screen.from[0]){if(await tab(name).count())await press(tab(name),name);else await press(button(page.locator('.px-page'),name),name);}};
 const items=async()=>{
  const groups=screen.groups?await page.locator(screen.groups).count():1;if(!groups)found.push(`nothing to choose from in ${screen.groups}`);
  for(let g=0;g<groups;g++){
   await show();if(screen.groups)await press(page.locator(screen.groups).nth(g),'grupo');
   for(let sheet=1;sheet<=10;sheet++){
    const all=page.locator(screen.list).filter({visible:true}),count=Math.min(await all.count(),screen.most??99);
    if(!count)found.push(`nothing to choose from in ${screen.list}`);
    for(let i=0;i<count;i++){
     await show();const item=all.nth(i),name=(await item.innerText()).split('\n').filter(t=>t.trim().length>2)[0]??await item.getAttribute('aria-label')??i;
     if(!await press(item,'lista'))continue;
     if(screen.detail)await must(tab(screen.detail),name,screen.detail);
     await pages(`${name}`);
    }
    await show();const next=page.locator('.ship-pagination button:visible').last();if(!await next.count()||await next.isDisabled()||!await press(next,'lista'))break;
   }
  }
 };
 /** The browser changes the size of the page while a field is in use: the keyboard comes and goes, or the phone turns and turns back. The frame stays in its place and the button acts. What went wrong came only in some runs. */
 const resized=async(where,{runs=10,start,field,type,sizes,button:name,acted})=>{
  const whole=page.viewportSize();if(who!=='populated'||whole.width!==390||whole.height!==844)return;
  for(let run=0;run<runs;run++){
   await start();const at=field();if(!await must(at,where,'the field in use'))return;
   for(const [width,height]of [...sizes,[390,844]]){
    // The clock runs while the size changes: the layouts on the way are measured too, as in a real browser.
    await page.clock.resume();await page.setViewportSize({width,height});await page.waitForTimeout(250);await page.clock.pauseAt(await page.evaluate(()=>Date.now())+1000);await pause();
    // Typing goes to the field in use: a tap would first move it into view.
    if(height===sizes[0][1]){await page.keyboard.press('Control+a');await page.keyboard.type(type);await pause();if(height===400)continue;}
    const size=`${where} ${width}x${height}`;await look(size);refuse(true);await press(button(page.locator('.px-page'),name),size);await page.waitForTimeout(50);await pause(200);refuse(false);
    if(!await acted())found.push(`${size} · the button does nothing: ${name}`);
    const toast=page.locator('.toast button');if(await toast.count())await press(toast.first(),size);
    if([width,height].join()!=='390,844'){await start();await press(field(),size);}
   }
  }
 };
 /** The keyboard leaves a review in the full screen less room than it needs: the field in use stays and keeps what is typed. */
 const typedInReview=async()=>{
  const {width,height}=page.viewportSize();if(who!=='populated'||width!==390||height!==650)return;
  await press(tab(screen.detail),'quantidade');await press(button(page.locator('.px-page'),'Revisar'),'quantidade');
  const field=page.locator('dialog[open]').getByLabel('Quantidade',{exact:true});if(!await field.isVisible()||!await press(field,'quantidade')){found.push('quantidade · not in reach: Quantidade');return;}
  await page.setViewportSize({width,height:400});await page.waitForTimeout(100);await pause(200);await page.keyboard.press('Control+a');await page.keyboard.type('4');await pause();
  const value=await field.inputValue().catch(()=>'gone');if(value!=='4')found.push(`quantidade · the field lost what was typed: ${value}`);
  await page.setViewportSize({width,height});await page.waitForTimeout(100);await pause(200);await look('quantidade');await close('quantidade');
 };
 const special={
  async login(){
   await look('entrar');await press(button(page,/independente/),'entrar');await look('criar conta');await press(button(page,/Já tenho/),'criar conta');
   await page.getByLabel('Comandante').fill('comandante_galactico_01');await page.getByLabel(/^Senha/).fill('uma senha longa');refuse(true);await press(button(page,'Entrar'),'entrar');await page.waitForTimeout(50);await pause();refuse(false);await look('entrar recusado');
  },
  async shell(){
   for(const [name,where]of[[/^Registros/,'registros'],['Ajuda','ajuda'],[/^Produção e detalhes/,'recursos'],[/^Operações ·/,'operações'],['Todos os setores','menu']]){
    if(await press(button(page.locator('.game-shell'),name),where)){await tabs(where);await close(where);}else found.push(`${where} · not in reach`);
   }
   await look('barra');
   await tabs('');if(await tab('Ampliação').count())await press(tab('Ampliação'),'aviso');
   const review=button(page.locator('.px-page'),/em tela cheia/);if(await review.count())await press(review,'aviso');
   const order=(await scope()).locator('.build-review .button').first();if(who!=='populated'&&await order.isDisabled())return;
   // The button is disabled while the page asks for its costs again.
   for(let n=0;n<100&&await order.isDisabled();n++){await page.waitForTimeout(50);await pause();}
   refuse(true);await press(order,'aviso');await answered();await pause(800);refuse(false);
   while(await page.locator('dialog[open]').count())await close('aviso');
   const toast=page.locator('.toast');
   if(!await toast.count())found.push('aviso · no message after a refused order');
   else{const box=await toast.boundingBox(),text=await toast.locator('span').boundingBox();if(box.height>text.height+48)found.push(`aviso · ${Math.round(box.height)} px high for ${Math.round(text.height)} px of text`);await look('aviso','.toast');await press(toast.getByRole('button'),'aviso');if(await toast.count())found.push('aviso · it cannot be closed');}
  },
  async missions(){
   const step=n=>page.getByRole('tab',{name:new RegExp(`^${n} ·`)});
   await must(step(3),'3 sem naves','3');await pages('3 sem naves');await must(step(2),'2','2');await pages('2 sem naves');await must(step(1),'1','1');await tabs('1',['Etapas da missão']);
   if(who==='new')return;
   await press(tab('Por classe'),'1');const amount=page.getByLabel('Quantidade Horizon'),more=page.locator('.px-mission-ships [data-qa-next]:visible');for(let n=0;n<20&&!await amount.isVisible()&&await more.count()&&await press(more,'1');n++);if(await amount.isVisible())await amount.fill('1');else found.push('1 · not in reach: Quantidade Horizon');
   const count=page.locator('.px-mission-ships input[type=number]:visible');await resized('1 em uso',{start:async()=>{await press(step(1),'1');await pause();},field:()=>count.first(),type:'1',sizes:[[844,390]],button:/^Escolher destino/,acted:async()=>await step(2).getAttribute('aria-selected')==='true'});await press(step(1),'1');
   await must(button(page,/^Escolher destino/),'1','Escolher destino');
   // The role takes the name of the field alone: the text of its label also holds the options.
   const field=name=>page.locator('.px-mission-destination,dialog[open]').getByRole('combobox',{name,exact:true}),here=page.locator('.px-mission-destination');
   const rewind=async where=>{for(let n=0;n<30&&await press(here.locator('[data-qa-previous]:visible'),where);n++);};
   /** Turns the pages from the first one, and opens the parts in the full screen, until the field is in view. */
   const reach=async(name,where)=>{
    const at=field(name).filter({visible:true}),next=here.locator('[data-qa-next]:visible');await rewind(where);
    for(let n=0;n<30;n++){
     if(await at.count())return at;
     for(const open of await button(here,/em tela cheia/).all())if(await press(open,where)){const more=page.locator('dialog[open] [data-qa-next]:visible');for(let m=0;m<30&&!await at.count()&&await press(more,where);m++);if(await at.count())return at;await close(where);}
     if(!await press(next,where))break;
    }
    found.push(`${where} · not in reach: ${name}`);
   };
   const shut=async where=>{while(await page.locator('dialog[open]').count())await close(where);};
   const choose=async(name,value,where)=>{const at=await reach(name,where);if(!at)return false;await at.selectOption(value);await pause();await shut(where);return true;};
   /** The button of a step, on the page that shows it. */
   const reachIn=async(area,name,where)=>{const at=button(page.locator(area),name),next=page.locator(`${area} [data-qa-next]:visible`);for(let n=0;n<30&&!await at.count()&&await press(next,where);n++);return must(at,where,name);};
   // The first choice of the step stands on its page: a phone does not have to open it in the full screen.
   const first=await reach('Missão','2');if(!first)return;if(await page.locator('dialog[open]').count())found.push('2 · only in the full screen: Missão');
   const options=await first.locator('option').evaluateAll(all=>all.map(o=>o.value));await shut('2');
   for(const value of Object.keys(missionFields))if(!options.includes(value))found.push(`2 · not in the list of missions: ${value}`);
   for(const value of options){
    const where=`2 ${value}`;if(!await choose('Missão',value,where))continue;
    if(value==='ATTACK'){await choose('Unidade estelar alvo',{index:1},where);await choose('Subsistema',{index:1},where);}
    if(value==='STELLAR_DELIVERY')await choose('Projeto de destino',{index:1},where);
    await rewind(where);near=new Set();await pages(where);
    const missing=['Missão','Planeta de destino','Coordenada X','Coordenada Y',...missionFields[value]??[]].filter(name=>!near.has(name));for(const name of missing)found.push(`${where} · not in reach: ${name}`);
    await must(button(page,/^Revisar missão/),where,'Revisar missão');near=new Set();
    if(!walked.length)await pages(`3 ${value}`);
    if(await reachIn('.px-mission-confirm',/^Calcular missão/,`3 ${value}`)){await page.waitForTimeout(50);await pause(200);await pages(`3 ${value} calculada`);}
    if(![...near].some(name=>/^Confirmar envio/.test(name)))found.push(`3 ${value} · not in reach: Confirmar envio`);
    walked.push(value);await must(step(2),`3 ${value}`,'2');
   }
   if(!options.length)found.push('2 · nothing to choose from in Missão');
   // A refusal stays above the steps: the first one keeps its fields and its button free.
   await must(step(3),'recusa','3');refuse(longRefusal);await reachIn('.px-mission-confirm',/^Calcular missão/,'recusa');await answered();await pause(200);refuse(false);
   const toast=page.locator('.toast button');if(await toast.count())await press(toast.first(),'recusa');
   if(!await page.locator('.ux-operations>.ux-warning').count())found.push('recusa · no message above the steps');
   await must(step(1),'recusa','1');await tabs('recusa 1',['Etapas da missão']);
  },
  async galaxy(){
   await tabs('');await press(tab('Mapa'),'mapa');const strange=page.locator('.spatial-system.unknown');if(await strange.count()){await strange.first().dispatchEvent('click');await pause();await must(tab('Sistema e missão'),'desconhecido','Sistema e missão');await pages('desconhecido');}else found.push('mapa · no unknown system');
   await press(tab('Mapa'),'mapa');await page.locator('.spatial-system.home').dispatchEvent('click');await pause();await press(tab('Mapa'),'mapa');
   if(!await must(button(page,'Abrir sistema'),'mapa','Abrir sistema'))return;
   for(let n=0;n<10&&!await page.locator('.orbital-labels button').count();n++){await page.waitForTimeout(50);await pause(200);}if(!await page.locator('.orbital-labels button').count())found.push('sistema · no planets');await look('sistema');
   // The names move with the scene; the list of planets stands still.
   for(let i=0;i<await page.locator('.orbital-labels button').count();i++){
    await press(tab('Mapa'),'sistema');const list=page.getByLabel('Selecionar planeta na órbita');if(!await list.isVisible()){found.push('sistema · not in reach: the list of planets');break;}
    await list.selectOption({index:i+1});await pause();
    await must(tab('Sistema e missão'),'planeta','Sistema e missão');await pages(`planeta ${i+1}`);
    const needs=button(page,/requisitos de colonização/);if(await needs.count()&&await press(needs,'planeta')){await pages('requisitos');await close('requisitos');}
   }
  },
 };
 await page.clock.pauseAt(await page.evaluate(()=>Date.now())+5000);await pause();
 if(special[view])await special[view]();
 else if(['diplomacy','market','reports'].includes(view)){await look('');const r=await relationsFlow(page,{view,filled:who!=='new',touch:true,onPage:look,settle:pause});screens=r.screens;found.push(...r.problems);small.push(...r.small);
  if(view==='market')await resized('oferta em uso',{start:async()=>{await press(tab(/^Ofertas abertas/),'oferta');await press(tab('Publicar oferta'),'oferta');},field:()=>page.getByLabel('Quantidade oferecida',{exact:true}),type:'2',sizes:[[390,400]],button:'Publicar oferta',acted:async()=>await page.locator('.toast').count()>0});
  if(view==='diplomacy'&&who!=='new'){const names=new Set();const cards=page.locator('.px-diplomacy .ship-card'),[back,next]=['first','last'].map(end=>page.locator('.px-diplomacy .ship-pagination button')[end]());
   for(let n=0;n<10&&await press(back,'império');n++);
   for(let n=0;n<10;n++){for(const card of await cards.all()){const whole=await card.locator('strong').evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1?el.textContent:'');if(whole)names.add(whole);}if(await next.isDisabled()||!await press(next,'império'))break;}
   for(const name of ['comandante_galactico_01','comandante_galactico_02'])if(!names.has(name))found.push(`império · the name cannot be read: ${name}`);}}
 else{if(view==='defense')await typedInReview();await tabs('');if(screen.list&&!(who==='new'&&view==='fleets'))await items();if(view==='shipyard'){await must(tab('Nave'),'comparação','Nave');if(await must(button(page.locator('.px-page'),'Comparar classes'),'comparação','Comparar classes')){await look('comparação');await close('comparação');}}
  // A phone up to 740 px high shows no bar with the worlds and the advice.
  if(view==='overview'&&page.viewportSize().height>740){if(await must(button(page.locator('.strategy-transmission'),/^Transmissão · /),'transmissão','Transmissão')){if(await page.locator('dialog[open]').count()){await look('transmissão');await close('transmissão');}else found.push('transmissão · the button opens no window');}}if(view==='stellar'){await must(button(page,/Mostrar seleção/),'seleção','Mostrar seleção');await tabs('seleção');}}
 if(view==='fleets'&&who!=='new')for(const kind of adviceKinds)if(![...advice].some(step=>kind.test(step)))found.push(`no such advice on the page: ${kind}`);
 if(who==='visited'&&!orbit)found.push('no line about the orbit');
 const names=[...seen];
 for(const wanted of screen.read??[])if(!read.some(t=>wanted.test(t)))found.push(`cannot be read: ${wanted}`);
 for(const wanted of who==='new'&&screen.fresh||screen.need)if(!(wanted instanceof RegExp?names.some(n=>wanted.test(n)):wanted.split('|').some(w=>names.some(n=>n===w||n.startsWith(w+' ·')))))found.push(`not in reach: ${wanted}`);
 // The same finding on several pages counts once, with the first place that shows it.
 const once=all=>[...new Map(all.map(p=>[p.split(' · ').slice(1).join(' · ')||p,p]).reverse()).values()].reverse(),problems=once(found),tiny=once(small);
 return {kind:'phone-reach',view,who,screens,...(view==='missions'?{missions:walked}:{}),problems,small:tiny,passed:!problems.length&&!tiny.length};
}
module.exports={phoneFlow,phoneStates,phoneOnly,phoneScreens,phoneSizes,phoneData,phoneVisit};
