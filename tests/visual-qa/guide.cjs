// Looks at the guide of a new empire, at each of its steps, and at the screens that it leads to, on staged data: npm run build && node tests/visual-qa/guide.cjs FOLDER
// scripts/visual-qa.cjs walks the screens of empires without this guide, because its dialog would cover them.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{execFileSync}=require('node:child_process');
const {launch}=require('../../scripts/visual-qa/browser.cjs');
const {inspectReach}=require('../../scripts/visual-qa/relations-flow.cjs');
const ROOT=path.resolve(__dirname,'../..'),DIST=path.join(ROOT,'frontend/dist'),folder=path.resolve(process.argv[2]??path.join(ROOT,'qa-artifacts/guide'));
const SIZES=[[390,844],[390,650],[360,640],[640,360],[844,390],[768,1024],[820,1180],[1366,768],[1440,900]],BASE=['solar_field','orbital_shipyard','civil_district','ore_extractor','research_lab','processor'],STEPS=[...BASE,'ship','research','mission','return'];
const mime={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ttf':'font/ttf','.woff2':'font/woff2'};
(async()=>{
 const fixtures=JSON.parse(execFileSync(process.env.STARZ_QA_PYTHON||path.join(ROOT,'.venv/bin/python'),[path.join(ROOT,'tests/visual-qa/fixtures.py')],{cwd:ROOT,encoding:'utf8',maxBuffer:5e6,stdio:['ignore','pipe','pipe']})),now=fixtures.now;
 const horizon=ready_at=>({id:'10000000-0000-4000-8000-000000000000',hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',crew:3,mass:10,ready_at,origin_planet_id:null}),{x,y}=fixtures.empty.state.system;
 const flight=(operation,change)=>({id:'60000000-0000-4000-8000-000000000001',name:'SURVEY · 1 naves',ship_ids:[horizon().id],mission:operation==='SURVEY'?'SURVEY':'MOVE',operation,status:'TRANSIT',x,y,destination_x:x+1,destination_y:y,departure_at:now-60,arrival_at:now+300,eta:300,propulsion:'chemical_drive',mode:'NORMAL',fuel_cost:9,...change});
 const job=(id,left)=>({id,started_at:now-60,complete_at:now+left}),work=[job('processor',1320)],upTo=(step,change)=>({first_session:STEPS.slice(0,STEPS.indexOf(step)+1),ships:[horizon(now-1)],...change});
 const START={raw_ore:5000,volatiles:3000,refined_alloy:13000,components:3600,ion_fuel:400,fusion_fuel:100};
 // A planet where only these stand, from the first installations of the guide: `energy` is what they give and use.
 const stands=(districts,[gives,uses],change={})=>({first_session:Object.keys(districts),districts,ships:[],fleets:[],stocks:START,population:{total:100,available:80,capacity:180},...change,capacities:{...fixtures.empty.state.capacities,energy_generation:gives,energy_consumption:uses,construction_slots:1,construction_slots_available:change.construction?.length?0:1,shipyard_slots:districts.orbital_shipyard??0,shipyard_slots_available:districts.orbital_shipyard??0}});
 const ONE={solar_field:1},TWO={...ONE,orbital_shipyard:1},THREE={...TWO,civil_district:1},FOUR={...THREE,solar_field:2,ore_extractor:1},FIVE={...FOUR,research_lab:1},ALL={...FIVE,processor:1},BUILD=['solar_field','civil_district','ore_extractor'],done=(list,last)=>({first_session:[...list,...(last?[last]:[])]}),built=(districts,...steps)=>({first_session:[...Array.isArray(districts)?districts:Object.keys(districts),...steps]});
 const astro=fixtures.catalog.technologies.find(t=>/Astrofísica/.test(t.name)).id;
 // The guide opens over any screen: this one draws no planet. Each look: its name, what the state has more, the address, and what must be read there.
 const looks=[
  ['1-energia',stands({},[0,0]),'relations',/O planeta ainda não tem nada\.[^]*não custa nada[^]*Ver o Campo solar/],['1-vazio',{...stands({},[0,0]),first_session:null},'development',/Resultado da construção[^]*Não custa nada: as peças vieram com a nave que pousou\./i,'panel'],
  ['2-espera',stands({},[0,0],{construction:[job('solar_field',20)],...done([],'solar_field')}),'relations',/Depois vem: Estaleiro orbital/],['2-estaleiro',stands(ONE,[8,0]),'relations',/A primeira demora: por isso ele vem cedo\.[^]*Ver o Estaleiro orbital/],
  ['2-gente',stands(ONE,[8,0],{population:{total:100,available:4,capacity:180}}),'relations',/precisa de 10 trabalhadores livres\. Acolha habitantes\./],['2-horizon',stands(TWO,[8,6]),'relations',/Ir ao Estaleiro/],
  ['3-gente',stands(TWO,[8,6],built(TWO,'ship')),'relations',/Ver o Distrito civil/],['3-energia',stands(THREE,[8,8],built(THREE,'ship')),'relations',/Extrator de ferrita usa 2 de energia e há 0 livre\. Amplie o Campo solar primeiro\./],
  ['3-espera',stands(THREE,[8,8],{construction:[job('solar_field',800)],...built(THREE,'ship')}),'relations',/Depois vem: Extrator de ferrita\. Enquanto isso, acolha 10 habitantes/],
  ['4-espera',stands(FOUR,[18.4,10],{...built(FOUR,'ship'),ships:[horizon(now+40)]}),'relations',/Sua Horizon fica pronta em 40s\. Enquanto isso, acolha/],['4-sem-nave',upTo('ship',{ships:[],stocks:START}),'relations',/Falta a Horizon/],['4-montagem',upTo('ship',{ships:[horizon(now+900)],construction:work,stocks:START}),'relations',/amplie o Extrator/],['4-explorar',upTo('ship'),'relations',/Toque em um sistema apagado/],
  // Step 2 was skipped in this browser, and the yard does not stand.
  ['4-sem-estaleiro',stands({solar_field:2,civil_district:1,ore_extractor:1},[18.4,4],built(BUILD)),'relations',/A Horizon é montada no Estaleiro\. Construa o Estaleiro orbital primeiro\.[^]*Ver o Estaleiro orbital/],
  ['4-sem-combustivel',upTo('ship',{stocks:{...START,ion_fuel:19}}),'relations',/A viagem gasta 20 de combustível, ida e volta\./],
  // The longest advices: each thing waits for another one.
  ['2-sem-volateis',stands({...ONE,volatile_well:1},[8,2],{...built(ONE),population:{total:100,available:4,capacity:180},stocks:{...START,volatiles:123}}),'relations',/Acolher habitantes gasta recursos\. Voláteis: faltam 277/],
  ['2-sem-casa',stands({solar_field:2,civil_district:1,processor:1},[18.4,18],{...built(ONE),population:{total:180,available:4,capacity:180},stocks:{...START,refined_alloy:123,volatiles:0}}),'relations',/e não há casa para mais gente\. Distrito civil usa 2 de energia e há 0,4 livre\. Campo solar espera por recursos\. Falta: Liga refinada, e para isso Voláteis\. Construa o Poço de voláteis primeiro\./],
  ['2-demolir',stands({solar_field:2,civil_district:1,processor:2},[18.4,18],{...built(ONE),population:{total:180,available:1,capacity:180}}),'relations',/Demola um nível de Processador de materiais: isso libera as duas\./],
  ['5-laboratorio',stands(FOUR,[18.4,10],{...built(FOUR,'ship','mission'),ships:[horizon(now-1)],fleets:[flight('SURVEY')]}),'relations',/Ver o Centro de Pesquisa/],['5-pesquisa',stands(FIVE,[18.4,13],{...built(FIVE,'ship','mission'),ships:[horizon(now-1)],fleets:[flight('SURVEY')]}),'relations',/Ver a pesquisa/],
  ['6-liga',stands(FIVE,[18.4,13],{...built(FIVE,'ship','research','mission'),ships:[horizon(now-1)],fleets:[flight('SURVEY')]}),'relations',/Ver o Processador/],
  ['7-ida',stands(ALL,[18.4,17],{...built(ALL,'ship','research','mission'),ships:[horizon(now-1)],fleets:[flight('SURVEY')]}),'relations',/a estrela acende no mapa\. Enquanto isso, pesquise /],['7-volta',stands(ALL,[18.4,17],{...built(ALL,'ship','research','mission'),ships:[horizon(now-1)],construction:[job('solar_field',1100)],stocks:{...START,refined_alloy:300},fleets:[flight('RETURN',{x:x+1,destination_x:x})]}),'relations',/toque na estrela que acendeu para ver os planetas\./],['7-sem-envio',upTo('research'),'relations',/Depois de explorar, a Horizon volta sozinha, e o sistema visitado mostra seus planetas no mapa\.[^]*Abrir o mapa/],
  ['8-fim',upTo('return'),'relations',/Seu império anda sozinho[^]*Ela pede o Laboratório de Engenharia Civil\./,'Ver'],
  ['obra',{first_session:null,construction:work},'development?building=processor',/Nível 2 em obra: pronto em 22min/,'panel'],['pesquisa-falta',{first_session:null},'research?tech='+astro,/^Falta: /m,'panel'],['pesquisa-laboratorio',{first_session:null},'research?tech=civil_tier_2',/Falta: construa o Laboratório de Engenharia Civil, em Instalações, e mais 1 requisito\./,'panel'],['nomes',{first_session:null},'development?building=processor',/Laboratório de Engenharia Civil/,'names'],['demolir',{first_session:null},'development?building=processor',/Demolir um nível/,'panel'],['fechar-duas-vezes',{first_session:[]},'relations',/.*/,'twice'],['producao',{first_session:null,stocks:{...fixtures.empty.state.stocks,refined_alloy:40,components:10}},'economy',/Faltam/,'panel'],['producao-vazio',{...stands({},[0,0]),first_session:null},'economy',/nível 1[^]*Não custa nada: as peças vieram com a nave que pousou\./i,'panel'],
  ['recusa',{first_session:null,stocks:{...fixtures.empty.state.stocks,refined_alloy:4000,components:1800}},'development?building=processor',/recursos locais insuficientes/,'panel'],
 ];
 // The longest answer of the server to an order of a building.
 const refusal='recursos locais insuficientes: Ferrita bruta (1.234,5), Liga refinada (1.234,5), Componentes (1.234,5)';
 const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://x').pathname,file=path.join(DIST,name==='/'?'index.html':name.replace(/^\/static\//,''));if(!file.startsWith(DIST)||!fs.existsSync(file)){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'text/html'});res.end(fs.readFileSync(file));});
 await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port,browser=await launch(['--disable-gpu-compositing','--disable-gpu-rasterization']),failures=[];fs.mkdirSync(folder,{recursive:true});
 const walk=async([name,change,route,read,act],[width,height])=>{
  const phone=width<=900||height<=500,context=await browser.newContext({viewport:{width,height},hasTouch:phone,reducedMotion:'reduce'}),page=await context.newPage(),where=`${name} ${width}x${height}`,found=new Set();page.setDefaultTimeout(8000);page.on('pageerror',e=>found.add(e.message));
  try{
   const f=structuredClone(fixtures.empty);Object.assign(f.state,change);f.universe.players[0].protected_until=now+600000;f.universe.buildings=f.universe.buildings.map(b=>change.construction?.some(j=>j.id===b.id)?{...b,level:b.level+1,next_level:b.next_level+1,production_multiplier:(b.level+2)*1.08**(b.level+1),cost:Object.fromEntries(Object.entries(b.cost).map(([r,n])=>[r,Math.ceil(n*1.6)]))}:b);
   // Its first research is done.
   if(name==='pesquisa-laboratorio')f.universe.research=f.universe.research.map(q=>({...q,requirements:q.requirements.filter(r=>!r.startsWith('Engenharia de construção'))}));
   // The state brings the same prices.
   f.state.building_quotes=Object.fromEntries(f.universe.buildings.map(b=>[b.id,b]));
   // What does not stand yet came with the ship.
   if(change.districts?.solar_field)Object.assign(f.state.building_quotes.solar_field,change.districts.solar_field===1?{level:1,next_level:2,cost:{refined_alloy:840,components:168}}:{level:2,next_level:3,cost:{refined_alloy:1344,components:269}});
   if(change.districts)for(const id of [...BASE,'volatile_well','fuel_refinery'])if(!change.districts[id]&&!change.construction?.some(j=>j.id===id)){const q={...f.state.building_quotes[id],level:0,next_level:1,cost:{},duration:45};f.state.building_quotes[id]=q;f.universe.buildings=f.universe.buildings.map(b=>b.id===id?q:b);}
   const answers={'/api/auth/me':{username:'VISUAL_QA_FIXTURE',empire_id:f.universe.empire_id,has_recovery_code:true},'/api/catalog':fixtures.catalog,'/api/state':f.state,'/api/universe':f.universe,'/api/galaxy':f.galaxy,'/api/universe/stellar':f.stellar,'/api/universe/stellar/custody':f.stellar_custody};
   await context.route('**/api/**',r=>{if(name==='recusa'&&r.request().method()==='POST')return r.fulfill({status:409,json:{detail:refusal}});const json=answers[new URL(r.request().url()).pathname];return json?r.fulfill({json}):r.fulfill({status:404,json:{detail:'No fixture.'}});});
   // These steps were skipped in this browser.
   const skipped={'7-sem-envio':['mission'],'4-sem-estaleiro':['ship']}[name];if(skipped)await context.addInitScript(([key,choice])=>localStorage.setItem(key,choice),[`starz.guide.v2.${f.universe.empire_id}`,JSON.stringify({skipped})]);
   // This look reads seconds. The screen counts them with this clock from the answer on: it stands, so that a slow machine reads the same.
   if(name==='4-espera')await context.addInitScript(()=>{performance.now=()=>0;});
   await page.goto(origin+'/#/'+route);await page.locator('.px-view').waitFor({timeout:20000});
   const press=at=>phone?at.tap():at.click(),seen=[];
   if(act==='Ver'){await page.getByText('Guia concluído. Veja o que vem depois.').waitFor();await page.locator('.px-header-actions').getByText('Guia concluído').waitFor();await page.waitForTimeout(300);const r=await page.evaluate(inspectReach,{whole:true,pans:'.map-pan',part:'.toast'});for(const p of r.problems)found.add('message · '+p);await page.screenshot({path:path.join(folder,`${name}-aviso-${width}x${height}.png`)});await press(page.getByRole('button',{name:'Ver',exact:true}));}
   // The second click of a double click on "Fechar" falls on what lies under it: on a phone on its side, the button of the guide.
   if(act==='twice'){const shut=page.getByRole('dialog').getByRole('button',{name:'Fechar',exact:true}),at=await shut.boundingBox();await page.mouse.dblclick(at.x+at.width/2,at.y+at.height/2,{delay:30});await page.waitForTimeout(900);if(await page.locator('dialog[open]').count())found.add('a double click on Fechar opens a window again');await page.screenshot({path:path.join(folder,`${name}-${width}x${height}.png`)});}
   // The whole name of each installation, at a size for a finger, and the tap that chooses it.
   if(act==='names'){
    const first=page.getByRole('tab',{name:'Instalações',exact:true}).filter({visible:true}),list=page.getByRole('button',{name:'Lista',exact:true}).filter({visible:true});if(await first.count())await press(first);if(await list.count())await press(list);await page.waitForTimeout(400);
    const names=await page.locator('.installation-tile-label>b').filter({visible:true}).allInnerTexts(),r=await page.evaluate(inspectReach,{whole:true,pans:'',part:'.installation-strip'});if(names.length!==13)found.add(`${names.length} names of 13`);for(const p of [...r.problems,...r.small])found.add(p);
    await page.screenshot({path:path.join(folder,`${name}-${width}x${height}.png`)});await press(page.locator('.installation-strip button').filter({hasText:'Laboratório de Engenharia Civil'}));if(!await page.locator('.installation-strip button[aria-pressed=true]').filter({hasText:'Laboratório de Engenharia Civil'}).count())found.add('the tap chooses nothing');seen.push(names.join('\n'));
   }
   if(act==='panel'&&phone)for(const tab of ['Ampliação','Pesquisa e plano','Detalhe']){const at=page.getByRole('tab',{name:tab,exact:true}).filter({visible:true});if(await at.count())await press(at);}
   if(act==='panel'){await page.waitForTimeout(500);const named=at=>page.getByRole('button',{name:at,exact:true}).filter({visible:true}),study=route.startsWith('research'),review=named(study?'Ver custo e pesquisar':'Revisar');if(study&&await named('Revisar').count())found.add('the button to the research says Revisar');if(await review.count())await press(review.first());}
   else if(!['names','twice'].includes(act))await page.getByRole('dialog').waitFor();
   // The refusal stands in the window where the order was given, whole and beside its button; without a window the message of the shell says it.
   if(name==='recusa'){
    const full=page.getByRole('button',{name:/em tela cheia/}).filter({visible:true});if(await full.count())await press(full.first());
    const inside=await page.locator('dialog[open]').count()>0,area=page.locator(inside?'dialog[open]':'.ux-inspector').last(),order=area.getByRole('button',{name:/^(Construir|Ampliar) /}).filter({visible:true});await press(order);
    const said=inside?area.locator('.order-refusal'):page.locator('.toast.error');await said.getByText(refusal).waitFor();await page.waitForTimeout(300);
    if(inside){const a=await order.boundingBox(),b=await said.boundingBox();if(b.y<0||b.y+b.height>height||Math.abs(b.y-a.y-a.height)>24)found.add(`the refusal is not beside its button: ${JSON.stringify([a,b])}`);}else if(await page.locator('.order-refusal').count())found.add('the refusal is said twice');
    if(!inside){for(const p of (await page.evaluate(inspectReach,{whole:true,pans:'.map-pan',part:'.toast'})).problems)found.add('message · '+p);seen.push(await said.innerText());await page.screenshot({path:path.join(folder,`${name}-aviso-${width}x${height}.png`)});}
   }
   let shots=0;
   /** Every page, and what a page opens in the full screen. */
   const pages=async open=>{
    for(let n=1;n<=12;n++){
     // The pages are measured after the first drawing: on a busy machine the time alone is not enough.
     await page.waitForTimeout(350);await page.evaluate(()=>new Promise(done=>{let frames=4;const next=()=>frames--?requestAnimationFrame(next):done();next();}));const scope=page.locator(open||act!=='panel'?'dialog[open]':'.ux-inspector').last(),part=open||act!=='panel'?undefined:'.ux-inspector';
     const r=await page.evaluate(inspectReach,{whole:true,pans:'.map-pan',part});for(const p of [...r.problems,...(width<=700||height<=500||!part?r.small:[])])if(phone||!/: \d+×\d+$/.test(p))found.add(`p${n} · ${p}`);
     seen.push(await scope.innerText());await page.screenshot({path:path.join(folder,`${name}-${++shots}-${width}x${height}.png`)});
     // Two texts of a price are not drawn over each other.
     for(const p of await page.evaluate(()=>[...document.querySelectorAll('.ux-costs li')].flatMap(li=>{const boxes=[...li.querySelectorAll('span,strong,small')].map(el=>{const range=document.createRange();range.selectNodeContents(el);return [el.textContent,range.getBoundingClientRect()];}).filter(([,b])=>b.width);return boxes.flatMap(([a,p],i)=>boxes.slice(i+1).filter(([,q])=>p.left<q.right-1&&q.left<p.right-1&&p.top<q.bottom-2&&q.top<p.bottom-2).map(([b])=>`${a} over ${b}`));})))found.add(p);
     const full=scope.getByRole('button',{name:/em tela cheia/}).filter({visible:true});if(!open&&await full.count()){await press(full.first());await pages(true);await press(page.locator('dialog[open]').last().getByRole('button',{name:'Fechar',exact:true}));}
     const next=scope.locator('[data-qa-next]').filter({visible:true}).first();if(!await next.count()||await next.isDisabled())break;await press(next);
    }
   };
   if(['names','twice'].includes(act));else if(name!=='recusa'||await page.locator('dialog[open]').count())await pages(act==='panel'&&await page.locator('dialog[open]').count()>0);
   if(name==='demolir'&&width<1200){const at=await page.getByRole('button',{name:'Demolir um nível',exact:true}).filter({visible:true}).last().boundingBox().catch(()=>null);if(at&&at.height<44)found.add(`Demolir um nível: ${at.height} high`);}
   if(!read.test(seen.join('\n')))found.add('not read: '+read);
  }catch(e){found.add(e.message.split('\n')[0]);}
  if(found.size)failures.push(`${where}: ${[...found].slice(0,5).join(' | ')}`);await context.close();
 };
 const only=process.argv[3],queue=looks.filter(l=>!only||l[0]===only).flatMap(l=>SIZES.map(s=>[l,s])),total=queue.length;await Promise.all(Array.from({length:5},async()=>{for(let next;(next=queue.shift());)await walk(...next);}));
 await browser.close();server.close();for(const f of failures)console.error(f);console.log(`${total-failures.length} of ${total} looks at the guide passed.`);assert.deepEqual(failures,[]);
})().catch(e=>{console.error(e.message.slice(0,300));process.exit(1);});
