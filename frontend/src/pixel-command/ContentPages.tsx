import {WorkspaceDialog} from './WorkspaceDialog';
import {Children,Fragment,cloneElement,isValidElement,useLayoutEffect,useRef,useState,type ReactElement,type ReactNode} from 'react';

function blocks(children:ReactNode,prefix='root'):ReactNode[]{return Children.toArray(children).flatMap((child,i)=>{
 const key=`${prefix}/${isValidElement(child)?child.key??i:i}`;
 return isValidElement<{children?:ReactNode}>(child)?child.type===Fragment?blocks(child.props.children,key):[cloneElement(child,{key})]:[child];
});}
/** What the button to the full screen names: a part that is one of many equal ones says which it is. */
const openName=(item:ReactNode,label:string)=>isValidElement<{'data-open-name'?:string}>(item)&&item.props['data-open-name']||label.toLowerCase();
/** Two equal texts may come with the same key: the second takes its place in the list, or React would keep the old element and every page would be measured beside its part. */
const itemKeys=(items:ReactNode[])=>{const seen=new Set<string>();return items.map((item,i)=>{let key=String(isValidElement(item)?item.key??i:i);if(seen.has(key))key+=`#${i}`;seen.add(key);return key;});};
/** A part opened in the full screen. When it is higher than the screen its texts turn in pages, and its orders, from the first button on, stay in view. */
function Expanded({item}:{item:ReactNode}){
 const mark=useRef<HTMLElement>(null),[tall,setTall]=useState(false);
 useLayoutEffect(()=>{const area=mark.current?.parentElement;if(!area||tall)return;
  let timer=0;
  // Pages are new elements and would take a field away from the player who types in it: they wait until the field is left, and until the tap that left it is over.
  const measure=()=>{const field=document.activeElement;if(!(field?.matches('input')&&area.contains(field))&&area.scrollHeight>area.clientHeight+1)setTall(true);},left=()=>{window.clearTimeout(timer);timer=window.setTimeout(measure,300);};
  const observer=new ResizeObserver(measure);observer.observe(area);area.addEventListener('focusout',left);measure();return()=>{window.clearTimeout(timer);area.removeEventListener('focusout',left);observer.disconnect();};},[item,tall]);
 if(!tall||!isValidElement<{className?:string;children?:ReactNode}>(item)||typeof item.type!=='string')return <>{item}<i hidden ref={mark}/></>;
 const isTitle=(part:ReactNode):part is ReactElement<{children?:ReactNode}>=>isValidElement(part)&&part.type==='h3',parts=blocks(item.props.children),orders=parts.findIndex(part=>isValidElement(part)&&part.type==='button'),end=orders<0?parts.length:orders;
 // A heading stays with the part below it.
 const texts=parts.slice(0,end).flatMap((part,i,all)=>isTitle(all[i-1])?[]:isTitle(part)?[<div key={part.key} data-page-title={String(part.props.children)}>{part}{all[i+1]}</div>]:[part]);
 return cloneElement(item,{className:`${item.props.className??''} paged-review`},<ContentPages key="texts" label="Textos da ordem">{texts}</ContentPages>,<div key="orders" className="paged-orders">{parts.slice(end)}</div>);
}
/** Finite pages measured from the available workspace, never a scrolling reading surface. */
export function ContentPages({children,label='Conteúdo',resetKey,className='',review:reviewName='Revisar'}:{children:ReactNode;label?:string;resetKey?:string;className?:string;/** The button that leads to the part with the order. */review?:string}){
 const items=blocks(children),keys=itemKeys(items),ref=useRef<HTMLDivElement>(null),[groups,setGroups]=useState<number[][]>([]),[page,setPage]=useState(0),[large,setLarge]=useState<number[]>([]),[expanded,setExpanded]=useState<string>();const focusPending=useRef(true);
 useLayoutEffect(()=>{focusPending.current=true;setPage(0);setExpanded(undefined);},[resetKey]);
 useLayoutEffect(()=>{const el=ref.current;if(!el)return;let frame=0,disposed=false;
 const measure=()=>{if(disposed)return;cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{const height=el.clientHeight; if(height<1){/* Under another tab: a window of these pages would lock the screen unseen. Without height alone they only make room for a keyboard. */if(!el.getClientRects().length)setExpanded(undefined);return;}const nodes=Array.from(el.children) as HTMLElement[];const next:number[][]=[[]],oversized:number[]=[];let used=0;
 nodes.forEach((node,i)=>{const old=node.style.cssText,hidden=node.hidden;node.hidden=false;node.style.cssText='display:block;position:absolute;visibility:hidden;width:100%';const content=node.querySelector<HTMLElement>('[data-content-block]')!;const shown=content.hidden;content.hidden=false;const blockHeight=content.getBoundingClientRect().height;const h=blockHeight+8;content.hidden=shown;if(blockHeight>height+1)oversized.push(i);node.style.cssText=old;node.hidden=hidden;if(used+h>height&&next[next.length-1].length){next.push([]);used=0;}next[next.length-1].push(i);used+=h;});
 setLarge(old=>JSON.stringify(old)===JSON.stringify(oversized)?old:oversized);setGroups(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);const selected=items.findIndex(item=>isValidElement<{"aria-pressed"?:boolean}>(item)&&item.props['aria-pressed']===true);if(focusPending.current&&resetKey!==undefined&&selected>=0){focusPending.current=false;setPage(Math.max(0,next.findIndex(group=>group.includes(selected))));}else{focusPending.current=false;setPage(p=>Math.min(p,next.length-1));}});};
 const observer=new ResizeObserver(measure);observer.observe(el);el.querySelectorAll(':scope > .page-item > [data-content-block]').forEach(node=>observer.observe(node));void document.fonts?.ready.then(measure);measure();return()=>{disposed=true;observer.disconnect();cancelAnimationFrame(frame);};},[children]);
 const review=items.findIndex(item=>isValidElement<{className?:string}>(item)&&item.props.className==='build-review');
 const expandedItem=expanded===undefined?undefined:items[keys.indexOf(expanded)];
 const pages=groups.length||1,current=groups[page]??items.map((_,i)=>i);
 const pageTitle=current.map(i=>items[i]).flatMap(item=>{if(!isValidElement<{className?:string;children?:ReactNode;'data-page-title'?:string}>(item))return [];if(item.props.className==='build-review')return ['Revisão da ordem'];if(item.props['data-page-title'])return [item.props['data-page-title']];if(['h2','h3'].includes(String(item.type))&&typeof item.props.children==='string')return [item.props.children];return [];})[0]??'Detalhes';
 return <div className={`content-pages ${className}`} aria-label={label}><div className="page-items" ref={ref}>{items.map((item,i)=><div className="page-item" key={keys[i]} hidden={!current.includes(i)}><div data-content-block hidden={large.includes(i)}>{item}</div>{large.includes(i)&&<button onClick={()=>setExpanded(keys[i])}>Abrir {openName(item,label)} em tela cheia →</button>}</div>)}</div><nav hidden={pages<=1} data-qa-pagination aria-label={`Paginação · ${label}`}><button data-qa-previous aria-label={`Página anterior · ${label}`} disabled={page===0} onClick={()=>setPage(page-1)}>←</button>{review>=0&&<button aria-pressed={current.includes(review)} onClick={()=>{setPage(Math.max(0,groups.findIndex(g=>g.includes(review))));if(large.includes(review))setExpanded(keys[review]);}}>{reviewName}</button>}<span aria-live="polite" title={pageTitle}><small>{pageTitle}</small><b>{page+1} / {pages}</b></span><button data-qa-next aria-label={`Próxima página · ${label}`} disabled={page>=pages-1} onClick={()=>setPage(page+1)}>→</button></nav>{expanded!==undefined&&<WorkspaceDialog title={label} onClose={()=>setExpanded(undefined)}><Expanded item={expandedItem}/></WorkspaceDialog>}</div>;
}
