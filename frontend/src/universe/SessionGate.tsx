import { useState, type ReactNode, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError,apiRequest } from '../api/client';
import './universe.css';
import { BootScreen } from '../components/shell/BootScreen';
type Account={username:string;extinction_notice_at?:number|null};
export function SessionGate({children}:{children:ReactNode}) {
 const me=useQuery({queryKey:['account'],queryFn:()=>apiRequest<Account>('/api/auth/me'),retry:false,refetchInterval:30000});
 if(me.isPending)return <BootScreen message="Conectando ao universo…"/>;
 if(me.error){
  if(me.error instanceof ApiError && me.error.status===401)return <Login />;
  return <div className="fatal" role="alert">Não foi possível verificar sua sessão. <button onClick={()=>void me.refetch()}>Tentar novamente</button></div>;
 }
 if(me.data.extinction_notice_at)return <ExtinctionNotice account={me.data} onRead={()=>me.refetch()}/>;
 return <>{children}</>;
}
function ExtinctionNotice({account,onRead}:{account:Account;onRead:()=>Promise<unknown>}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function read(event:FormEvent){event.preventDefault();setBusy(true);setError('');try{await apiRequest('/api/auth/extinction-notice',{method:'POST'});await onRead();}catch(e){setError((e as Error).message);setBusy(false);}}
 return <main className="universe-login"><form onSubmit={e=>void read(e)}><span className="eyebrow">COMANDANTE {account.username}</span><h1>STARZ</h1><h2>Seu império anterior foi extinto</h2><p>Ele acabou por inatividade em {new Date(account.extinction_notice_at!*1000).toLocaleDateString('pt-BR')}. Os planetas ficaram livres para colonização, e as naves, os recursos e os acordos daquele império terminaram.</p><p>Um novo império já espera por você, com o começo normal e uma nova proteção de iniciante.</p>{error&&<p role="alert">{error}</p>}<button className="button" disabled={busy}>{busy?'Abrindo…':'Assumir o novo império'}</button></form></main>;
}
function Login(){
 const [register,setRegister]=useState(false),[username,setName]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function submit(event:FormEvent){event.preventDefault();setBusy(true);setError('');try{await apiRequest(`/api/auth/${register?'register':'login'}`,{method:'POST',body:JSON.stringify({username,password})});window.location.hash='/universe';window.location.reload();}catch(e){setError((e as Error).message);setBusy(false);}}
 return <main className="universe-login"><form onSubmit={e=>void submit(e)}><span className="eyebrow">PERSISTENT UNIVERSE</span><h1>STARZ</h1><p>Uma civilização sua. Um universo compartilhado.</p><p>Indústria, pesquisa e viagens continuam enquanto você está offline. Sem turnos, prazo final ou vitória obrigatória.</p><h2>{register?'Fundar um império':'Acessar seu império'}</h2><label>Comandante<input autoComplete="username" value={username} onChange={e=>setName(e.target.value)} pattern="[a-zA-Z][a-zA-Z0-9_]{2,23}" required minLength={3} maxLength={24}/></label><label>Senha (mínimo 12 caracteres)<input type="password" autoComplete={register?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)} minLength={12} maxLength={128} required/></label>{error&&<p role="alert">{error}</p>}<button className="button" disabled={busy}>{busy?'Conectando…':register?'Criar conta e império':'Entrar'}</button><button className="button button-ghost" type="button" onClick={()=>setRegister(!register)}>{register?'Já tenho conta':'Criar uma conta independente'}</button><small>Experimento local. Use outra janela anônima ou outro perfil do navegador para o segundo jogador.</small></form></main>;
}
