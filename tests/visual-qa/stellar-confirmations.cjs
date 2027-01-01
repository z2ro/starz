// Opens the confirmations of Engenharia estelar on a phone, on staged data, except an attack and the claim, conquest, acceptance and cancellation of custody: its text is whole and its buttons can be tapped.
// scripts/visual-qa.cjs runs it after the walk of that screen. No order is sent: the runner answers only a calculation.
const path=require('node:path');
/** Runs in the browser: how much of the text and of the buttons a player sees, in percent, and what hides the rest. */
function seen(el){
 let free=0,all=0;const over=new Set(),range=document.createRange(),boxes=[],broken=[];
 for(let walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),node;(node=walker.nextNode());)for(const {0:word,index}of node.data.matchAll(/\S+/g)){
  range.setStart(node,index);range.setEnd(node,index+word.length);const rects=[...range.getClientRects()];boxes.push(...rects);if(new Set(rects.map(r=>Math.round(r.top))).size>1)broken.push(word);
 }
 if(el.matches('button'))boxes.push(el.getBoundingClientRect());
 for(const r of boxes)for(const fx of [.1,.5,.9])for(const fy of [.1,.5,.9]){
  all++;const x=r.left+r.width*fx,y=r.top+r.height*fy,hit=document.elementFromPoint(x,y);
  if(hit&&(hit===el||el.contains(hit)))free++;else over.add(hit?hit.getAttribute('aria-label')??(hit.labels?.[0]?.firstChild?.data||hit.textContent.trim().slice(0,50)||hit.tagName):'outside the screen');
 }
 return {percent:all?Math.floor(free/all*100):0,over:[...over],broken};
}
const UNITS=[['89100000','Cancelar conserto','conserto'],['8a100000','Cancelar conserto','conserto-maior'],['87000000','Cancelar bombardeio','bombardeio']];
async function stellarConfirmations(page,{output}){
 const size=page.viewportSize(),problems=[],looks=[];
 const pause=async(ms=40)=>{await page.clock.runFor(ms);await page.waitForTimeout(16);await page.clock.runFor(40);};
 const button=(name,area=page.locator('body'))=>area.getByRole('button',{name,exact:typeof name==='string'}).filter({visible:true});
 const tap=async(at,where)=>{
  // A busy machine takes longer for a tap; what covers the button is there at each try.
  for(let n=0;n<3;n++)try{await at.first().tap({timeout:2000});await pause(200);return true;}catch{await pause(200);}
  problems.push(`${where} · cannot be tapped`);return false;
 };
 const shut=async()=>{for(const dialogs=page.locator('dialog[open]');await dialogs.count();){const before=await dialogs.count();await tap(button('Fechar',dialogs.last()),'Fechar');if(await dialogs.count()>=before){await page.keyboard.press('Escape');await pause();}}};
 /** Turns the pages of a part, and opens what is too large for them in the full screen, until the control is there. */
 const turnTo=async(at,deck)=>{
  const pages=page.locator(`.content-pages[aria-label="${deck}"]`),back=pages.locator(':scope > nav [data-qa-previous]'),next=pages.locator(':scope > nav [data-qa-next]'),turns=async nav=>await nav.isVisible()&&!await nav.isDisabled()&&await tap(nav,deck);
  for(let n=0;n<20&&await turns(back);n++);
  for(let n=0;n<20;n++){
   if(await at.count())return true;
   for(const open of await button(/^Abrir .+ em tela cheia/,pages).all()){await tap(open,deck);if(await at.count())return true;await shut();}
   if(!await turns(next))return false;
  }
  return false;
 };
 const look=async(where,parts,shot)=>{
  for(const [name,at]of parts){const r=await at.count()?await at.first().evaluate(seen):{percent:0,over:['not there'],broken:[]};looks.push(`${where} · ${name}: ${r.percent}%`);if(r.percent<100)problems.push(`${where} · ${name}: ${r.percent}% seen, under ${r.over.join(', ')}`);for(const word of r.broken)problems.push(`${where} · ${name}: broken word: ${word}`);}
  if(shot)await page.screenshot({path:path.join(output,`stellar-${shot}-${size.width}x${size.height}.png`),timeout:20000});
 };
 const main=name=>tap(page.getByRole('tablist',{name:'Engenharia estelar',exact:true}).getByRole('tab',{name,exact:true}),name);
 const choose=async(name,deck)=>{const list=button('Mostrar seleção de engenharia estelar');if(await list.count())await tap(list,'Lista');const at=button(name,page.locator('.stellar-roster'));if(!await turnTo(at,deck)){problems.push(`not in the list: ${name}`);return false;}const taken=await tap(at,String(name));await shut();return taken;};
 const operation=async id=>await choose(new RegExp('^'+id),'Unidades estelares')&&tap(page.getByRole('tab',{name:'Operação',exact:true}),'Operação');
 await page.clock.pauseAt(await page.evaluate(()=>Date.now())+5000);await pause();
 await main('Unidades');
 for(const [id,name,where]of UNITS){
  if(!await operation(id))continue;
  if(!await turnTo(button(name),'Operação da unidade')){problems.push(`${where} · not in reach: ${name}`);continue;}
  await tap(button(name),where);await pause(800);
  const ask=page.locator('.stellar-ask'),back=button('Voltar',ask);
  await look(where,[['warning',ask.locator('p')],['Confirmar',button('Confirmar',ask)],['Voltar',back]],where);
  if(await tap(back,`${where} · Voltar`)&&await ask.count())problems.push(`${where} · "Voltar" does not go back`);
  await shut();
 }
 // A journey, one that ends a repair, and a bombardment: what the calculation says stands above both orders.
 const field=name=>page.getByRole('combobox',{name,exact:true}).filter({visible:true});
 for(const [id,action]of [['84000000','move'],['89100000','move'],['84000000','bombard']]){
  const where=`${action} ${id}`;if(!await operation(id))continue;
  for(const [name,value]of [['Operação',action],['Planeta de destino',{index:action==='move'?2:1}]]){if(await turnTo(field(name),'Operação da unidade')){await field(name).selectOption(value);await pause(200);await shut();}else problems.push(`${where} · not in reach: ${name}`);}
  if(!await tap(button('Calcular operação estelar'),`${where} · Calcular`))continue;
  const result=page.locator('.stellar-detail p[role=status]').filter({visible:true});for(let n=0;n<40&&!await result.count();n++){await page.waitForTimeout(50);await pause();}
  await pause(200);await turnTo(result,'Operação da unidade');await look(where,[['result',result],['Calcular',button('Calcular operação estelar')],['Confirmar',button('Confirmar operação estelar')]],`${action}-${id}`);
 }
 await main('Custódia');
 for(const action of ['offer','rebuild','repatriate','withdraw','decommission']){
  const where=`custódia ${action}`,deck='Preparação de custódia';if(!await choose(/Núcleo selado/,'Núcleos sob observação'))continue;
  await tap(page.getByRole('tab',{name:'Ação',exact:true}),where);if(!await turnTo(field('Ação de custódia'),deck)){problems.push(`${where} · not in reach: Ação de custódia`);continue;}
  await field('Ação de custódia').selectOption(action);await pause(200);await shut();await tap(button('Revisar custódia'),where);
  const warning=page.getByText(/^Custos, pesquisa e presença/).filter({visible:true});await turnTo(warning,deck);const inFull=await page.locator('dialog[open]').count();
  await look(where,[['warning',warning]],inFull&&`custodia-${action}-tela-cheia`);await shut();await look(where,[['Confirmar',button(/^Confirmar /,page.locator('.stellar-confirm'))]],`custodia-${action}`);
 }
 await main('Projetos');
 if(await turnTo(button('Cancelar projeto'),'Fases do projeto'))await look('projeto',[['Cancelar projeto',button('Cancelar projeto')],['Iniciar próxima fase',button('Iniciar próxima fase')]],'projeto');else problems.push('projeto · not in reach: Cancelar projeto');
 return {kind:'stellar-confirmations',passed:!problems.length,problems,small:[],looks};
}
module.exports={stellarConfirmations};
