import {createContext,useEffect,useRef,type ReactNode,type RefObject} from 'react';
/** The window around a part, for what it says only there. */
export const WindowContext=createContext<RefObject<HTMLDialogElement|null>|undefined>(undefined);
/** The second click of a double click on "Fechar" falls on what lies under the window, and may open it again: it is no choice. */
function swallowSecond(first:{clientX:number;clientY:number;detail:number}){
 if(!first.detail)return;// The keyboard.
 const stop=(e:MouseEvent)=>{if(e.detail&&Math.hypot(e.clientX-first.clientX,e.clientY-first.clientY)<12){e.preventDefault();e.stopPropagation();}};
 document.addEventListener('click',stop,true);setTimeout(()=>document.removeEventListener('click',stop,true),500);
}
export function WorkspaceDialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);return <dialog ref={ref} className="workspace-dialog" aria-label={title} onCancel={onClose}><header><h2>{title}</h2><button onClick={e=>{swallowSecond(e);onClose();}}>Fechar</button></header><div><WindowContext.Provider value={ref}>{children}</WindowContext.Provider></div></dialog>}
