// Diplomacia, Mercado and Relatórios: walks every tab, card and page of the panel and tells what a player cannot reach.
// Runs inside the real browser: what the shell cuts, what lies under another element and names broken inside a word.
function inspectReach(){
 const root=document.querySelector('dialog[open]')??document.querySelector('.relations-board'),problems=[],small=[],shortened=[],controls=[];
 const shown=el=>{const r=el.getBoundingClientRect();if(r.width<=1||r.height<=1)return false;for(let p=el;p;p=p.parentElement){const s=getComputedStyle(p);if(s.visibility==='hidden'||s.clipPath.includes('inset(50%)'))return false;}return true;};
 const cut=(el,r)=>{
  if(r.left< -1||r.top< -1||r.right>innerWidth+1||r.bottom>innerHeight+1)return `outside the screen (${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)})`;
  for(let p=el;p&&p.tagName!=='DIALOG';p=p.parentElement){const s=getComputedStyle(p);if(s.overflowX==='visible'&&s.overflowY==='visible')continue;const b=p.getBoundingClientRect();if(r.left<b.left-2||r.right>b.right+2||r.top<b.top-2||r.bottom>b.bottom+2)return s.textOverflow==='ellipsis'&&r.top>=b.top-2&&r.bottom<=b.bottom+2?'ellipsis':`cut by ${p.className||p.tagName}`;}
 };
 const nameOf=el=>el.getAttribute('aria-label')??(el.matches('input,select')?[...el.labels[0].childNodes].filter(n=>n.nodeType===3).map(n=>n.data).join(''):el.textContent).trim().slice(0,60);
 for(const el of root.querySelectorAll('button,a[href],input,select')){
  if(!shown(el))continue;
  const r=el.getBoundingClientRect(),name=nameOf(el),inline=el.tagName==='A'&&!!el.closest('.board-header,.ux-warning');let why=cut(el,r);
  if(!why&&getComputedStyle(el).pointerEvents!=='none')for(const [x,y]of[[r.left+r.width/2,r.top+r.height/2],[r.left+4,r.top+4],[r.right-4,r.top+4],[r.left+4,r.bottom-4],[r.right-4,r.bottom-4]]){const hit=document.elementFromPoint(x,y);if(!inline&&hit!==el&&!el.contains(hit)){why=`covered by ${hit?.className||hit?.tagName}`;break;}}
  if(why)problems.push(`${name}: ${why}`);
  // A link inside a sentence is as high as its line.
  if(!inline&&(r.height<43.5||r.width<43.5))small.push(`${name}: ${Math.round(r.width)}×${Math.round(r.height)}`);
  controls.push({name,ok:!why});
  if(el.tagName==='SELECT'){
   const s=getComputedStyle(el),pen=document.createElement('canvas').getContext('2d');pen.font=s.font;const room=el.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)-16;
   for(const option of el.options)if(pen.measureText(option.text).width>room)problems.push(`option "${option.text}" does not fit in ${name}`);
  }
 }
 // A card may shorten a line, because the panel beside it gives the same words whole.
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),range=document.createRange();
 for(let node;(node=walker.nextNode());){
  const el=node.parentElement;if(el.closest('option,svg')||!shown(el))continue;
  for(const {0:word,index}of node.data.matchAll(/\S+/g)){
   range.setStart(node,index);range.setEnd(node,index+word.length);const rects=[...range.getClientRects()].filter(r=>r.width>0);if(!rects.length)continue;
   if(/^\p{L}+$/u.test(word)&&new Set(rects.map(r=>Math.round(r.top))).size>1){problems.push(`broken word: ${word}`);continue;}
   const why=cut(el,range.getBoundingClientRect());if(why){(why==='ellipsis'&&el.closest('.ship-card')?shortened:problems).push(`text "${node.data.trim().slice(0,40)}": ${why}`);break;}
  }
 }
 return {problems,small,shortened,controls};
}

async function relationsFlow(page,{view,touch=false,onPage}){
 const board=page.locator('.relations-board'),found=[],small=[],shortened=[],seen=new Set();let screens=0;
 // Two frames: ContentPages measures in the first one.
 const pause=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
 const press=async at=>{
  const name=await at.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return el.contains(hit)?'':el.getAttribute('aria-label')??(el.textContent.slice(0,60)||el.tagName);});
  if(name){found.push(`cannot be pressed: ${name}`);return false;}
  await(touch?at.tap():at.click());return true;
 };
 const look=async where=>{
  screens++;let r=await page.evaluate(inspectReach);
  // The pages are measured again after a change of tab; only what stays is a problem.
  if(r.problems.length){await page.waitForTimeout(200);r=await page.evaluate(inspectReach);}
  found.push(...r.problems.map(p=>`${where} · ${p}`));shortened.push(...r.shortened.map(p=>`${where} · ${p}`));small.push(...r.small.map(p=>`${where} · ${p}`));for(const c of r.controls)if(c.ok)seen.add(c.name);
  if(onPage)await onPage(where);return r;
 };
 const step=async next=>{if(!await next.count()||!await next.isVisible()||await next.isDisabled())return false;if(!await press(next))return false;await pause();return true;};
 /** Every page of the panel; `each` runs on each of them. */
 const pages=async(area,where,each)=>{
  const nav=area.locator('.content-pages > nav').first(),next=nav.locator('[data-qa-next]'),back=nav.locator('[data-qa-previous]');
  for(let n=0;n<30&&await step(back);n++);
  for(let n=1;n<=30;n++){await look(`${where} p${n}`);if(each)await each();if(!await step(next))break;}
  for(let n=0;n<30&&await step(back);n++);
 };
 const cards=async(area,where)=>{
  if(!await area.locator('.ship-strip').count()){await look(where);return;}
  for(let sheet=1,n=1;sheet<=30;sheet++){
   const here=area.locator('.fleet-list .ship-card');
   for(let i=0;i<await here.count();i++,n++){await press(here.nth(i));await pause();await pages(area,`${where} ${n}`);}
   if(!await step(area.locator('.ship-pagination button').last()))break;
  }
 };
 const tab=async name=>{await press(board.getByRole('tab',{name}));await pause();};
 const need=(names,where)=>{for(const name of names)if(!seen.has(name))found.push(`${where} · not reached: ${name}`);};
 if(view==='diplomacy')await cards(board.locator('.px-diplomacy'),'império');
 if(view==='reports')for(const [name,where]of[[/^Inteligência/,'observação'],[/^Batalhas/,'batalha'],[/^Diário/,'diário']]){
  await tab(name);const area=board.locator('.report-area:visible').first();
  if(where==='diário'&&await area.locator('.content-pages').count())await pages(area,where);else await cards(area,where);
 }
 if(view==='market'){
  await cards(board.locator('.market-orders').first(),'oferta');
  await tab('Publicar oferta');seen.clear();
  const form=board.locator('.market-orders').nth(1),left={Oferecer:'volatiles',Receber:'raw_ore','Quantidade oferecida':'31','Quantidade desejada':'17'},stock=new Set();
  // Changes a field only on the page that shows it, as a player does.
  await pages(form,'formulário',async()=>{
   for(const name of Object.keys(left)){
    const amount=/^Quantidade/.test(name),field=amount?form.getByLabel(name,{exact:true}):form.locator(`.offer-side[data-page-title="${name}"]`).locator('select,[role=group]');if(!await field.isVisible())continue;
    if((await page.evaluate(inspectReach)).problems.some(p=>p.startsWith(name+':')))continue;
    const kind=await field.evaluate(el=>el.tagName);
    if(kind==='SELECT')await field.selectOption(left[name]);else if(kind==='INPUT'){if(!await press(field))continue;await field.fill(left[name]);}
    else if(!await press(field.getByRole('button').nth(left[name]==='volatiles'?3:1)))continue;
    delete left[name];
   }
   for(const text of await form.locator('.offer-side:visible small').allInnerTexts())if(/no planeta/.test(text))stock.add(text);
  });
  for(const name of Object.keys(left))found.push(`formulário · not changed: ${name}`);
  if(stock.size<2)found.push('formulário · the stock of both resources is not shown');
  need(['Publicar oferta'],'formulário');
  if(!Object.keys(left).length){
   const review=await form.getByLabel('Revisão da oferta',{exact:true}).textContent();
   if(!/Reserva31\D.*Recebe15,3\D/.test(review))found.push(`formulário · the review shows other values: ${review}`);
   if(!await form.getByRole('button',{name:'Publicar oferta',exact:true}).isEnabled())found.push('formulário · the order cannot be sent');
  }
  await tab(/^Ofertas abertas/);
 }
 return {kind:'relations-reach',view,screens,problems:[...new Set(found)],small:[...new Set(small)],shortened:[...new Set(shortened)],passed:!found.length&&(!touch||!small.length)};
}
module.exports={relationsFlow};
