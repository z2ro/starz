import {createContext,useEffect,useRef,type ReactNode,type RefObject} from 'react';
/** The window around a part, for what it says only there. */
export const WindowContext=createContext<RefObject<HTMLDialogElement|null>|undefined>(undefined);
export function WorkspaceDialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);return <dialog ref={ref} className="workspace-dialog" aria-label={title} onCancel={onClose}><header><h2>{title}</h2><button onClick={onClose}>Fechar</button></header><div><WindowContext.Provider value={ref}>{children}</WindowContext.Provider></div></dialog>}
