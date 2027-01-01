import { useMemo, useState, type ReactNode, type FormEvent } from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { ApiError,apiRequest } from '../api/client';
import './universe.css';
import { BootScreen } from '../components/shell/BootScreen';
import { SessionContext,codeProblem,failure,nameProblem,passwordProblem,reopenReminder,type Account } from './session';
import { AskCode,CodePage,PasswordField } from './sessionCode';
type NewCode={username:string;code:string;entering:boolean};
export function SessionGate({children}:{children:ReactNode}) {
 // A code and the form that asks for one belong to one account. They live here and nowhere else, and only an answer that names another account, or none, takes them away: no network and an error of the server do not.
 const [fresh,setFresh]=useState<NewCode>(),[asking,setAsking]=useState<string>();
 // A hidden tab does not check: a page that belongs to one account checks as soon as the player comes back to it.
 const client=useQueryClient(),me=useQuery({queryKey:['account'],queryFn:whoIsIn,retry:false,refetchInterval:30000,refetchOnWindowFocus:Boolean(fresh||asking)}),account=me.data;
 const session=useMemo(()=>({account:account??undefined,askCode:()=>setAsking(account?.username)}),[account]);
 if(fresh&&fresh.username!==account?.username)setFresh(undefined);
 if(asking&&asking!==account?.username)setAsking(undefined);
 /** An older check that is still on its way must not speak after this answer. */
 async function settle(now:Account|null){await client.cancelQueries({queryKey:['account']});client.setQueryData<Account|null>(['account'],now);}
 /** Asks the server now, because another tab may have changed the account since the last check. */
 async function stillIn(username:string){const now=await whoIsIn();await settle(now);return now?.username===username;}
 async function showCode(owner:Account,code:string,entering:boolean){await settle({...owner,has_recovery_code:true});setAsking(undefined);setFresh({username:owner.username,code,entering});}
 if(me.isPending)return <BootScreen message="Conectando ao universo…"/>;
 if(fresh)return <CodePage {...fresh} onDone={()=>{if(fresh.entering)enter();else setFresh(undefined);}}/>;
 if(account===null)return <Login onCode={(owner,code)=>showCode(owner,code,true)}/>;
 if(account&&asking&&!account.extinction_notice_at)return <AskCode username={asking} stillIn={()=>stillIn(asking)} onCode={code=>showCode(account,code,false)} onBack={()=>{setAsking(undefined);void me.refetch();}}/>;
 if(me.error||!account)return <div className="fatal" role="alert">Não foi possível verificar sua sessão. <button onClick={()=>void me.refetch()}>Tentar novamente</button></div>;
 if(account.extinction_notice_at)return <ExtinctionNotice key={account.username} account={account} stillIn={()=>stillIn(account.username)} onRead={()=>me.refetch()}/>;
 return <SessionContext value={session}>{children}</SessionContext>;
}
/** The account of the session, or null without one. Everything else that goes wrong says nothing about the account. */
async function whoIsIn(){try{return await apiRequest<Account>('/api/auth/me');}catch(e){if(e instanceof ApiError&&e.status===401)return null;throw e;}}
/** The reload clears what the memory holds of the page before: passwords, a code, the data of another account. */
function enter(){window.location.hash='/universe';window.location.reload();}
function ExtinctionNotice({account,stillIn,onRead}:{account:Account;stillIn:()=>Promise<boolean>;onRead:()=>Promise<unknown>}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function read(event:FormEvent){event.preventDefault();setBusy(true);setError('');try{if(!await stillIn())return;await apiRequest('/api/auth/extinction-notice',{method:'POST'});await onRead();}catch(e){setError((e as Error).message);setBusy(false);}}
 return <main className="universe-login"><form onSubmit={e=>void read(e)}><span className="eyebrow">COMANDANTE {account.username}</span><h1>STARZ</h1><h2>Seu império anterior foi extinto</h2><p>Ele acabou por inatividade em {new Date(account.extinction_notice_at!*1000).toLocaleDateString('pt-BR')}. Os planetas ficaram livres para colonização, e as naves, os recursos e os acordos daquele império terminaram.</p><p>Um novo império já espera por você, com o começo normal e uma nova proteção de iniciante.</p>{error&&<p role="alert">{error}</p>}<button className="button" disabled={busy}>{busy?'Abrindo…':'Assumir o novo império'}</button></form></main>;
}
type Mode='login'|'register'|'recover';
function Login({onCode}:{onCode:(owner:Account,code:string)=>Promise<void>}){
 const [mode,setMode]=useState<Mode>('login'),[username,setName]=useState(''),[code,setCode]=useState(''),[password,setPassword]=useState(''),[shown,show]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const register=mode==='register',recover=mode==='recover';
 function go(next:Mode){if(recover||next==='recover'){setPassword('');setCode('');}show(false);setError('');setMode(next);}
 async function submit(event:FormEvent){
  event.preventDefault();show(false);
  const name=username.trim(),problem=nameProblem(name)||(recover?codeProblem(code):'')||passwordProblem(password);
  if(problem){setError(problem);return;}
  setBusy(true);setError('');
  try{
   const {recovery_code:made,...account}=await apiRequest<Account&{recovery_code?:string}>(`/api/auth/${mode}`,{method:'POST',body:JSON.stringify(recover?{username:name,code,password}:{username:name,password})});
   if(made)await onCode(account,made);
   else if(mode!=='login')throw new Error('The answer came without its code.');
   else{if(account.has_recovery_code===false)reopenReminder(account);enter();}
  }catch(e){setError(failure(e,mode==='login'?'Tente de novo.':recover?'A senha pode já ter mudado: entre com a nova e faça outro código em “Código de recuperação”.':'A conta pode já existir: entre e faça outro código em “Código de recuperação”.'));setBusy(false);}
 }
 return <main className={`universe-login session-page session-${mode}`}><form noValidate onChange={()=>setError('')} onSubmit={e=>void submit(e)}><span className="eyebrow">UNIVERSO PERSISTENTE</span><h1>STARZ</h1>{!recover&&<><p>Uma civilização sua. Um universo compartilhado.</p><p>Indústria, pesquisa e viagens continuam enquanto você está offline. Sem turnos, prazo final ou vitória obrigatória.</p></>}<h2>{recover?'Recuperar a conta':register?'Fundar um império':'Acessar seu império'}</h2>{recover&&<p>Use o código que você guardou e escolha uma senha nova. Você recebe outro código no lugar dele.</p>}<label>Comandante<input autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={e=>setName(e.target.value)} required/></label>
  {recover&&<label>Código de recuperação<input autoComplete="off" autoCapitalize="characters" spellCheck={false} value={code} onChange={e=>setCode(e.target.value)} required/></label>}
  {recover?<PasswordField label="Senha nova (mínimo 12 caracteres)" value={password} onChange={setPassword} autoComplete="new-password" shown={shown} onShow={show}/>
   :<label>Senha (mínimo 12 caracteres)<input type="password" autoComplete={register?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)} minLength={12} required/></label>}
  {error&&<p role="alert">{error}</p>}<button className="button" disabled={busy}>{busy?'Conectando…':recover?'Trocar a senha e entrar':register?'Criar conta e império':'Entrar'}</button>
  {recover?<button className="button button-ghost" type="button" disabled={busy} onClick={()=>go('login')}>Voltar</button>
   :<button className="button button-ghost" type="button" disabled={busy} onClick={()=>go(register?'login':'register')}>{register?'Já tenho conta':'Criar uma conta independente'}</button>}
  {mode==='login'&&<button className="button button-ghost" type="button" disabled={busy} onClick={()=>go('recover')}>Esqueci a senha</button>}
  {recover?<details className="session-lost"><summary>Não tenho o código</summary><p>Peça ao administrador do servidor uma senha provisória. Entre com ela e faça um código novo no jogo.</p></details>
   :<small>Experimento local. Use outra janela anônima ou outro perfil do navegador para o segundo jogador.</small>}</form></main>;
}
