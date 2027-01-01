import {useContext,useEffect,useRef,useState,type FormEvent} from 'react';
import {apiRequest} from '../api/client';
import {SessionContext,closeReminder,failure,reminderClosed,type Account} from './session';

/** A password with a button that shows it. It is hidden again when the form is sent: a browser keeps what it holds as plain text. */
export function PasswordField({label,value,onChange,autoComplete,shown,onShow}:{label:string;value:string;onChange:(value:string)=>void;autoComplete:'current-password'|'new-password';shown:boolean;onShow:(shown:boolean)=>void}){
 return <div className="session-password"><label>{label}<input type={shown?'text':'password'} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} value={value} onChange={e=>onChange(e.target.value)} minLength={autoComplete==='new-password'?12:undefined} required/></label><button className="button button-ghost" type="button" aria-label={shown?'Ocultar senha':'Mostrar senha'} onClick={()=>onShow(!shown)}>{shown?'Ocultar':'Mostrar'}</button></div>;
}

/** The only time that a code is on the screen. */
export function CodePage({username,code,entering,onDone}:{username:string;code:string;entering:boolean;onDone:()=>void}){
 const [kept,setKept]=useState(false),[copied,setCopied]=useState(''),text=useRef<HTMLElement>(null);
 async function copy(){
  try{await navigator.clipboard.writeText(code);setCopied('Código copiado.');}
  catch{
   // Without HTTPS a browser has no clipboard object: the code is selected and copied the old way.
   const range=document.createRange();range.selectNodeContents(text.current!);const selection=getSelection();selection?.removeAllRanges();selection?.addRange(range);
   setCopied(document.execCommand?.('copy')?'Código copiado.':'Não foi possível copiar: anote o código.');
  }
 }
 return <main className="universe-login session-page session-code-page"><form onSubmit={e=>{e.preventDefault();if(kept)onDone();}}><span className="eyebrow">COMANDANTE {username}</span><h1>STARZ</h1><h2>Seu código de recuperação</h2>
  <p className="session-code"><code ref={text}>{code.split(/(?<=-)/).map((group,i)=><span key={i}>{group}</span>)}</code></p>
  <button className="button" type="button" onClick={()=>void copy()}>Copiar código</button><span className="session-copied" role="status">{copied}</span>
  <p>Com o nome e este código você volta à conta se esquecer a senha. <strong>Ele não aparece de novo.</strong> Se o perder, peça ao administrador do servidor.</p>
  <p>Se esta página fechar antes, a conta continua sua: abra o jogo e faça outro em “Código de recuperação”.</p>
  <label className="session-kept"><input type="checkbox" checked={kept} onChange={e=>setKept(e.target.checked)}/>Guardei o código</label>
  <button className="button" disabled={!kept}>{entering?'Entrar no jogo':'Voltar ao jogo'}</button></form></main>;
}

/** A new code for who is in the game: the current password proves who asks. */
export function AskCode({username,stillIn,onCode,onBack}:{username:string;stillIn:()=>Promise<boolean>;onCode:(code:string)=>Promise<void>;onBack:()=>void}){
 const [password,setPassword]=useState(''),[shown,show]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),open=useRef(false);
 useEffect(()=>{open.current=true;return()=>{open.current=false;};},[]);
 async function submit(event:FormEvent){
  event.preventDefault();show(false);
  if(!password){setError('Digite a senha atual.');return;}
  // The server takes no longer password, so this one cannot be right.
  if([...password].length>128){setError('A senha pode ter no máximo 128 caracteres.');return;}
  setBusy(true);setError('');let sent=false;
  try{
   // The answer with a code does not name its account. Asked before, the password goes to no other account; asked after, the code stands under no other name.
   if(!await stillIn())return;
   sent=true;
   const {recovery_code}=await apiRequest<{recovery_code?:string}>('/api/auth/recovery-code',{method:'POST',body:JSON.stringify({password})});
   if(!recovery_code)throw new Error('The answer came without its code.');
   // A form that was closed on the way met another account, even if the first one is back.
   if(await stillIn()&&open.current)await onCode(recovery_code);
  }catch(e){setError(failure(e,sent?'O código anterior pode já não valer: faça outro em “Código de recuperação”.':'Tente de novo.'));setBusy(false);}
 }
 return <main className="universe-login session-page"><form noValidate onChange={()=>setError('')} onSubmit={e=>void submit(e)}><span className="eyebrow">COMANDANTE {username}</span><h1>STARZ</h1><h2>Código de recuperação</h2>
  <p>Com ele você volta à conta se esquecer a senha. O código novo aparece uma vez, e o anterior deixa de valer.</p>
  <p>Para trocar a senha: faça um código, saia da conta e use “Esqueci a senha”.</p>
  <input type="text" autoComplete="username" value={username} readOnly hidden/>
  <PasswordField label="Senha atual" value={password} onChange={setPassword} autoComplete="current-password" shown={shown} onShow={show}/>
  {error&&<p role="alert">{error}</p>}<button className="button" disabled={busy}>{busy?'Gerando…':'Gerar código novo'}</button><button className="button button-ghost" type="button" disabled={busy} onClick={onBack}>Voltar ao jogo</button></form></main>;
}

/** One line on the first screen of the game for an account without a code, until it is closed. */
export function CodeReminder(){
 const {account,askCode}=useContext(SessionContext);
 return account?.has_recovery_code===false?<Reminder key={account.empire_id} account={account} askCode={askCode}/>:null;
}
function Reminder({account,askCode}:{account:Account;askCode:()=>void}){
 const [closed,setClosed]=useState(()=>reminderClosed(account));
 return closed?null:<aside className="session-reminder" aria-label="Conta sem código de recuperação"><p>Conta sem código de recuperação: faça um para trocar a senha ou recuperar o acesso.</p><button onClick={askCode}>Fazer código</button><button aria-label="Fechar o aviso do código" onClick={()=>{closeReminder(account);setClosed(true);}}>Fechar</button></aside>;
}
