// Plays the first session on a real local server, by taps and clicks alone: node tests/visual-qa/first-session.cjs ORIGIN WIDTHxHEIGHT FOLDER [ship: skip the step of the Horizon]
// The server is disposable, at a STARZ_SPEED from 1 to 60: at a higher one a research ends before the walk can count it. The walk does what the guide says and nothing else: each order that it advises must be taken.
// It writes when each step was reached and how long there was nothing to do. The pictures go to FOLDER.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {launch}=require('../../scripts/visual-qa/browser.cjs');
const {inspectReach}=require('../../scripts/visual-qa/relations-flow.cjs');
const [origin,size,folder,skip]=process.argv.slice(2),[width,height]=size.split('x').map(Number),phone=width<700,STEPS=7;
const RECORD=['solar_field','orbital_shipyard','civil_district','ore_extractor','research_lab','processor','ship','research','mission','return'];
let page;
(async()=>{
 fs.mkdirSync(folder,{recursive:true});const browser=await launch(['--disable-gpu-compositing','--disable-gpu-rasterization']),errors=[];
 const context=await browser.newContext({viewport:{width,height},hasTouch:phone,reducedMotion:'reduce',locale:'pt-BR',timezoneId:'America/Sao_Paulo'});page=await context.newPage();
 page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 const press=async at=>phone?at.tap():at.click(),button=name=>page.getByRole('button',{name,exact:typeof name==='string'}).filter({visible:true}).first(),link=name=>page.getByRole('link',{name}).filter({visible:true}).first(),tab=name=>page.getByRole('tab',{name}).filter({visible:true}).first();
 const dialog=page.getByRole('dialog',{name:'Guia de primeiros passos'});let n=0;
 const shot=name=>page.screenshot({path:path.join(folder,`${size}-${String(++n).padStart(2,'0')}-${name}.png`)});
 const close=async()=>{while(await page.locator('dialog[open]').count())await press(page.locator('dialog[open]').last().getByRole('button',{name:'Fechar',exact:true}));};
 const turnTo=async(at,next)=>{await page.waitForTimeout(500);for(let i=0;i<20&&!await at.isVisible();i++){const whole=button(/em tela cheia/);await press(await whole.count()?whole:page.locator(next).filter({visible:true}).first());await page.waitForTimeout(150);}};
 const state=()=>page.evaluate(()=>fetch('/api/state').then(r=>r.json()));
 // The levels that stand and those under way: a first level may be ready before the walk looks.
 const levels=async()=>{const s=await state();return Object.values(s.districts).reduce((sum,n)=>sum+n,s.construction.length);};
 const began=()=>(Date.now()-born)/60000,clock=()=>began().toFixed(1)+' min';let born=0;

 await page.goto(origin);await press(page.getByRole('button',{name:/independente/}));
 const name='guia_'+width+'_'+Date.now().toString().slice(-6);await page.getByLabel('Comandante').fill(name);await page.getByLabel(/^Senha/).fill('uma senha bem longa');await shot('criar-conta');await press(page.locator('form button:not([type=button])').first());
 born=Date.now();await page.getByText('Guardei o código').waitFor();await press(page.getByText('Guardei o código'));await press(button('Entrar no jogo'));
 // It opens by itself, once, over a planet with nothing on it.
 await dialog.getByRole('heading',{name:'Ligue a energia',exact:true}).waitFor();const first=await state();
 assert.deepEqual([first.districts,first.ships,first.defenses.units,first.first_session],[{},[],[],[]]);assert.equal(first.population.total,100);assert.equal(first.capacities.construction_slots,1);
 await close();await shot('planeta-vazio');await page.reload();await button(`Guia 0/${STEPS}`).waitFor();assert.equal(await dialog.count(),0);

 const mission=async()=>{
   // The first tap on a star selects it, wherever the star is.
   const stars=page.locator('.spatial-system.unknown');await stars.first().waitFor();await page.waitForTimeout(400);const tried=[];
   const home=(await page.locator('.galaxy-view select, select').filter({visible:true,hasText:/Mundo natal|Planeta natal/}).first().innerText()).match(/(?:Mundo|Planeta) natal · (-?\d+):(-?\d+)/).slice(1).map(Number),far=key=>{const [x,y]=key.split(':').map(Number);return Math.hypot(x-home[0],y-home[1]);};
   // The nearest is the last one, and the mission goes to it.
   const keys=(await stars.evaluateAll(all=>all.map(el=>el.dataset.systemKey))).sort((a,b)=>far(b)-far(a));
   for(const key of keys){
    if(phone){await press(tab('Mapa'));await page.waitForTimeout(60);}
    const star=page.locator(`.spatial-system[data-system-key="${key}"]`);
    // Any point of the star that a finger can reach: the edge of the map cuts some of them.
    const at=await star.evaluate(el=>{const b=el.querySelector('.system-hit').getBoundingClientRect();for(const p of [[.5,.5],[.25,.5],[.75,.5],[.5,.25],[.5,.75]]){const x=b.x+b.width*p[0],y=b.y+b.height*p[1];if(el.contains(document.elementFromPoint(x,y)))return{x,y};}return null;});if(!at)continue;
    if(phone)await page.touchscreen.tap(at.x,at.y);else await page.mouse.click(at.x,at.y);await page.waitForTimeout(60);
    tried.push([key,await star.getAttribute('aria-pressed'),Math.round(at.x),Math.round(at.y)]);
   }
   console.log(size,'estrelas tocadas:',tried.length,'não escolhidas:',JSON.stringify(tried.filter(t=>t[1]!=='true')));assert(tried.length>0);assert(tried.every(t=>t[1]==='true'));
   const near=page.locator('.spatial-system.unknown[aria-pressed=true]');if(!phone)assert(await near.count());
   if(phone)await press(tab('Sistema e missão'));
   await turnTo(link(/^Planejar missão para/),'.system-detail [data-qa-next]');await press(link(/^Planejar missão para/));
   const amount=page.getByLabel('Quantidade Horizon').filter({visible:true});await turnTo(amount,'.px-mission-ships [data-qa-next]');await amount.fill('1');
   if(await page.locator('dialog[open]').count())await press(page.locator('dialog[open]').getByRole('button',{name:'Fechar',exact:true}));
   await press(button(/^Escolher destino/));assert.equal(await page.getByRole('combobox',{name:/^Missão/}).inputValue(),'SURVEY');await press(button(/^Revisar missão/));
   await press(button('Calcular missão'));await page.getByText(/^Tempo de viagem/).waitFor();await page.waitForTimeout(200);
   for(const at of [page.getByText(/^Tempo de viagem/),button(/^Confirmar envio de 1/)]){const box=await at.boundingBox();assert(box&&box.y>=0&&box.y+box.height<=height,'result and order in view');}
  await shot('missao-calculada');await press(button(/^Confirmar envio de 1/));
  // The next advice is right only after the answer of the server to this order.
  const sent=async()=>(await state()).first_session.includes('mission');for(let i=0;i<80&&!await sent();i++)await page.waitForTimeout(250);assert(await sent(),'the ship is on its way');
 };
 const order=async(at,pager)=>{await turnTo(at,pager);await page.waitForTimeout(200);assert(await at.isEnabled(),'the guide advises what cannot be ordered: '+await at.innerText());};
 /** Does what the advice leads to. False when there is only the wait. */
 const follow=async(href,text,cta)=>{
  const go=async to=>{await press(dialog.getByRole('link',{name:cta,exact:true}));await dialog.waitFor({state:'detached'});await page.locator('.px-page-'+to+' .px-view').waitFor();};
  const url=new URL(href.replace(/^#?/,''),'http://x');
  if(/Pode fechar o jogo|está chegando|volta em|em viagem por mais/.test(text)||url.pathname==='/economy')return false;
  if(url.searchParams.get('building')){
   await go('development');const before=await levels(),at=button(/^(Construir|Ampliar) /);await order(at,'.ux-inspector [data-qa-next]');await shot('obra-'+url.searchParams.get('building'));
   // A double click is one order.
   if(phone){await at.tap();await at.tap({timeout:400}).catch(()=>{});}else await at.dblclick();
   for(let i=0;i<80&&await levels()===before;i++)await page.waitForTimeout(250);await page.waitForTimeout(500);assert.equal(await levels(),before+1,'a double click sends one order');return true;
  }
  if(url.pathname==='/research'){
   await go('research');const at=button(/^Pesquisar /);await order(at,'.research-inspector [data-qa-next]');await shot('pesquisa');const active=async()=>Object.values((await state()).research_domains).filter(j=>j.active).length,before=await active();await press(at);
   for(let i=0;i<20&&await active()===before;i++)await page.waitForTimeout(250);assert.equal(await active(),before+1);return true;
  }
  if(url.searchParams.get('section')==='population'){await go('development');const at=button(/^Acolher 10 /);await order(at,'.ux-recruit [data-qa-next]');const before=(await state()).population.total;await press(at);for(let i=0;i<20&&(await state()).population.total===before;i++)await page.waitForTimeout(250);assert.equal((await state()).population.total,before+10);return true;}
  if(url.pathname==='/shipyard'){
   await go('shipyard');if(phone)await press(page.locator('.naval-ship-row').filter({hasText:'Horizon',visible:true}).first());const at=button('Construir nave');await order(at,'.naval-inspector [data-qa-next]');await shot('estaleiro');await press(at);
   for(let i=0;i<20&&!(await state()).ships.length;i++)await page.waitForTimeout(250);assert.equal((await state()).ships.length,1);return true;
  }
  if(url.pathname==='/galaxy'){await go('galaxy');await mission();return true;}
  throw new Error('the guide leads nowhere known: '+href+' · '+text);
 };

 const seen=new Set(),reached=[],waits=[],limit=Date.now()+120*60000;let idle=0,said='';
 while(Date.now()<limit){
  // The last step is done with the guide closed, and its end speaks.
  if(await button('Guia concluído').count())break;
  await close();if(await button('Guia concluído').count())break;
  await press(button(new RegExp(`^Guia \\d/${STEPS}$`)));await dialog.waitFor();await page.waitForTimeout(250);
  const title=await dialog.locator('.ux-guide-body h2').first().innerText(),text=await dialog.locator('.ux-guide-body p').first().innerText(),at=dialog.locator('.ux-guide-actions a').first(),href=await at.getAttribute('href'),cta=await at.innerText(),count=(await page.locator('.px-header-actions').innerText()).match(/Guia (\d)\/\d/i)?.[1];
  if(!reached.length||reached.at(-1)[0]!==title){reached.push([title,clock(),count]);console.log(size,clock(),`[${count}/${STEPS}]`,title);}
  if(skip&&title==='Construa a Horizon'){await press(dialog.getByRole('button',{name:'Pular esta etapa',exact:true}));console.log(size,clock(),'    pulada');await page.waitForTimeout(700);continue;}
  const key=title+text.replace(/\d+h|\d+min|\d+s|[\d,.]+/g,'#');
  if(!seen.has(key)){seen.add(key);const reach=await page.evaluate(inspectReach,{whole:true,pans:''});assert.deepEqual([...reach.problems,...(phone?reach.small:[])],[],`${title} ${size}`);await shot('guia-'+title.normalize('NFD').replace(/[^\w ]/g,'').toLowerCase().replaceAll(' ','-'));console.log(size,clock(),'   ',text,'→',cta);}
  const acted=await follow(href,text,cta);
  if(acted){if(idle){waits.push([(Date.now()-idle)/60000,said]);idle=0;}await page.waitForTimeout(300);}
  else{if(!idle){idle=Date.now();said=title+': '+text;}await close();await page.waitForTimeout(3000);}
 }
 if(idle)waits.push([(Date.now()-idle)/60000,said]);
 const end=await state();assert.deepEqual(end.first_session,RECORD);assert(end.fleets.every(f=>f.status==='ARRIVED'),'the ship is at home');
 console.log(size,clock(),'guia concluído');for(const [minutes,why]of waits)console.log(size,`   ${minutes.toFixed(1)} min sem nada a pedir ·`,why);console.log(size,`   maior espera: ${Math.max(0,...waits.map(w=>w[0])).toFixed(1)} min`);
 // The ship may come home while the window of the last order is open: the message lies under it.
 await close();await page.getByText('Guia concluído. Veja o que vem depois.').waitFor();await shot('aviso-do-fim');await press(button('Ver'));await page.getByRole('heading',{name:'Seu império anda sozinho'}).waitFor();await page.waitForTimeout(250);assert(await page.getByText(/^(Falta da base|O nível 2 do Distrito civil|Amplie o Processador)/).isVisible(),'the end is in view');await shot('fim');console.log(size,'fim:',(await page.locator('.ux-guide-body p').allInnerTexts()).join(' / '));
 const reach=await page.evaluate(inspectReach,{whole:true,pans:''});assert.deepEqual(reach.problems,[]);assert.deepEqual(errors,[]);
 const other=await(await browser.newContext({viewport:{width,height},hasTouch:phone,storageState:{cookies:await context.cookies(),origins:[]}})).newPage();await other.goto(origin);await other.getByRole('button',{name:'Guia concluído',exact:true}).waitFor();assert.equal(await other.locator('dialog[open]').count(),0);
 await page.reload();await button('Ajuda').waitFor();assert.equal(await page.getByText(/^Guia concluído/).count(),0);
 console.log(size,`${STEPS}/${STEPS}, também em outro navegador`);await browser.close();
})().catch(async e=>{console.error(size,e);await page?.screenshot({path:path.join(folder,size+'-falha.png'),timeout:5000}).catch(()=>{});process.exit(1);});
