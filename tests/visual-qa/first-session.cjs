// Plays the first session on a real local server, by taps and clicks alone: node tests/visual-qa/first-session.cjs ORIGIN WIDTHxHEIGHT FOLDER
// The server is disposable and runs at STARZ_SPEED=60. Every step of the guide is checked against its button, and its picture goes to FOLDER.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {launch}=require('../../scripts/visual-qa/browser.cjs');
const {inspectReach}=require('../../scripts/visual-qa/relations-flow.cjs');
const [origin,size,folder]=process.argv.slice(2),[width,height]=size.split('x').map(Number),phone=width<700;
let page;
(async()=>{
 fs.mkdirSync(folder,{recursive:true});const browser=await launch(['--disable-gpu-compositing','--disable-gpu-rasterization']),errors=[];
 const context=await browser.newContext({viewport:{width,height},hasTouch:phone,reducedMotion:'reduce',locale:'pt-BR',timezoneId:'America/Sao_Paulo'});page=await context.newPage();
 page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 const press=async at=>phone?at.tap():at.click(),button=name=>page.getByRole('button',{name,exact:typeof name==='string'}).filter({visible:true}).first(),link=name=>page.getByRole('link',{name}).filter({visible:true}).first(),tab=name=>page.getByRole('tab',{name}).filter({visible:true}).first();
 const dialog=page.getByRole('dialog',{name:'Guia de primeiros passos'});let n=0;
 const shot=name=>page.screenshot({path:path.join(folder,`${size}-${String(++n).padStart(2,'0')}-${name}.png`)});
 /** The dialog shows this step, nothing of it is cut, and the button under it has this count. */
 const step=async(title,count,name)=>{
  await dialog.getByRole('heading',{name:title,exact:true}).waitFor();await page.waitForTimeout(250);
  if(count!==undefined)assert.match(await page.locator('.px-header-actions').innerText(),new RegExp(`Guia ${count}/6`,'i'),title);
  const reach=await page.evaluate(inspectReach,{whole:true,pans:''});assert.deepEqual([...reach.problems,...(phone?reach.small:[])],[],`${title} ${size}`);await shot(name);
 };
 const guide=async()=>{while(await page.locator('dialog[open]').count())await press(page.locator('dialog[open]').last().getByRole('button',{name:'Fechar',exact:true}));const open=button(/^Guia \d\/6$/);await press(open);await dialog.waitFor();},follow=async(name,to)=>{await press(dialog.getByRole('link',{name,exact:true}));await dialog.waitFor({state:'detached'});await page.locator('.px-page-'+to+' .px-view').waitFor();};
 const turnTo=async(at,next)=>{await page.waitForTimeout(500);for(let i=0;i<20&&!await at.isVisible();i++){const whole=button(/em tela cheia/);await press(await whole.count()?whole:page.locator(next).filter({visible:true}).first());await page.waitForTimeout(150);}};
 const state=()=>page.evaluate(()=>fetch('/api/state').then(r=>r.json())),record=async()=>(await state()).first_session;
 const ticked=count=>page.locator('.px-header-actions').getByText(`Guia ${count}/6`).waitFor({timeout:20000});

 await page.goto(origin);await press(page.getByRole('button',{name:/independente/}));
 const name='guia_'+width+'_'+Date.now().toString().slice(-6);await page.getByLabel('Comandante').fill(name);await page.getByLabel(/^Senha/).fill('uma senha bem longa');await shot('criar-conta');await press(page.locator('form button:not([type=button])').first());
 await page.getByText('Guardei o código').waitFor();await press(page.getByText('Guardei o código'));await press(button('Entrar no jogo'));
 // It opens by itself, once.
 await step('Veja o que você produz',0,'etapa-1-producao');await follow('Ver produção','economy');await ticked(1);await guide();
 await step('Construa a Horizon',1,'etapa-2-horizon');await page.reload();await button('Guia 1/6').waitFor();assert.equal(await dialog.count(),0);assert.deepEqual(await record(),[]);await guide();await follow('Ir ao Estaleiro','shipyard');
 if(phone)await press(page.locator('.naval-ship-row').filter({hasText:'Horizon',visible:true}).first());
 await shot('estaleiro');await press(button('Construir nave'));await ticked(2);
 await guide();await step('Amplie o Processador',2,'etapa-3-processador');await follow('Ver o Processador','development');await turnTo(button(/^(Construir|Ampliar) Processador/),'.ux-inspector [data-qa-next]');
 await shot('processador');const twice=button(/^(Construir|Ampliar) Processador/);if(phone){await twice.tap();await twice.tap({timeout:400}).catch(()=>{});}else await twice.dblclick();await ticked(3);
 const note=page.getByText(/^Nível 2 em obra: pronto em \d/).filter({visible:true});await note.first().waitFor();await button('Pedir também o nível 3').waitFor();assert((await note.first().boundingBox()).y+10<height);assert.equal((await state()).construction.length,1,'a double click sends one order');await shot('processador-pedido');
 await guide();await step('Inicie uma pesquisa',3,'etapa-4-pesquisa');await follow('Ver a pesquisa','research');await turnTo(button(/^Pesquisar Engenharia energética/),'.research-inspector [data-qa-next]');
 await shot('pesquisa');await press(button(/^Pesquisar Engenharia energética/));await ticked(4);
 await guide();await step('Explore um sistema vizinho',4,'etapa-5-espera');const wait=await dialog.locator('.ux-guide-body p').innerText();console.log(size,'espera:',wait);
 await dialog.getByText(/^Toque em um sistema apagado/).waitFor({timeout:40000});await step('Explore um sistema vizinho',4,'etapa-5-explorar');await follow('Abrir o mapa','galaxy');
 // The first tap on a star selects it, wherever the star is.
 const stars=page.locator('.spatial-system.unknown');await stars.first().waitFor();await page.waitForTimeout(400);await shot('mapa');const tried=[];
 const home=(await page.locator('.galaxy-view select, select').filter({visible:true,hasText:'Mundo natal'}).first().innerText()).match(/Mundo natal · (-?\d+):(-?\d+)/).slice(1).map(Number),far=key=>{const [x,y]=key.split(':').map(Number);return Math.hypot(x-home[0],y-home[1]);};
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
 await shot('estrela-escolhida');await turnTo(link(/^Planejar missão para/),'.system-detail [data-qa-next]');await press(link(/^Planejar missão para/));
 const amount=page.getByLabel('Quantidade Horizon').filter({visible:true});await turnTo(amount,'.px-mission-ships [data-qa-next]');await amount.fill('1');await shot('uma-horizon');
 if(await page.locator('dialog[open]').count())await press(page.locator('dialog[open]').getByRole('button',{name:'Fechar',exact:true}));
 await press(button(/^Escolher destino/));assert.equal(await page.getByRole('combobox',{name:/^Missão/}).inputValue(),'SURVEY');await press(button(/^Revisar missão/));await shot('calcular');
 await press(button('Calcular missão'));await page.getByText(/^Tempo de viagem/).waitFor();await page.waitForTimeout(200);
 for(const at of [page.getByText(/^Tempo de viagem/),button(/^Confirmar envio de 1/)]){const box=await at.boundingBox();assert(box&&box.y>=0&&box.y+box.height<=height,'result and order in view');}
 await shot('missao-calculada');await press(button(/^Confirmar envio de 1/));await ticked(5);
 await guide();await step('Receba a nave de volta',5,'etapa-6-viagem');console.log(size,'viagem:',await dialog.locator('.ux-guide-body p').innerText());await press(dialog.getByRole('button',{name:'Fechar',exact:true}));
 // The last step is done with the guide closed, and its end speaks.
 await page.getByText('Guia concluído. Veja o que vem depois.').waitFor({timeout:120000});await button('Guia concluído').waitFor();assert.deepEqual(await record(),['ship','processor','research','mission','return']);assert((await state()).fleets.every(f=>f.status==='ARRIVED'),'the ship is at home');await shot('aviso-do-fim');await press(button('Ver'));await page.getByRole('heading',{name:'Seu império anda sozinho'}).waitFor();await page.waitForTimeout(250);assert(await page.getByText(/^Agora amplie o Processador/).isVisible(),'the end is in view');await shot('fim');console.log(size,'fim:',(await page.locator('.ux-guide-body p').allInnerTexts()).join(' / '));
 const reach=await page.evaluate(inspectReach,{whole:true,pans:''});assert.deepEqual(reach.problems,[]);assert.deepEqual(errors,[]);
 const other=await(await browser.newContext({viewport:{width,height},hasTouch:phone,storageState:{cookies:await context.cookies(),origins:[]}})).newPage();await other.goto(origin);await other.getByRole('button',{name:'Guia concluído',exact:true}).waitFor();assert.equal(await other.locator('dialog[open]').count(),0);
 await page.reload();await button('Ajuda').waitFor();assert.equal(await page.getByText(/^Guia concluído/).count(),0);
 console.log(size,'6/6, também em outro navegador');await browser.close();
})().catch(async e=>{console.error(size,e);await page?.screenshot({path:path.join(folder,size+'-falha.png'),timeout:5000}).catch(()=>{});process.exit(1);});
