import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SessionGate } from '../frontend/src/universe/SessionGate';
import { apiRequest } from '../frontend/src/api/client';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('protects mutations with an explicit CSRF header without changing GET callers',async()=>{
 const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({})});vi.stubGlobal('fetch',fetcher);
 await apiRequest('/api/universe/mission',{method:'POST',body:'{}'});
 expect(fetcher.mock.calls[0][1].headers['x-starz-request']).toBe('1');
 expect(fetcher.mock.calls[0][1].headers['content-type']).toBe('application/json');
 await apiRequest('/api/state');expect(fetcher.mock.calls[1][1]).toBeUndefined();
});
it('shows independent account registration instead of gameplay after a 401',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>({ok:false,status:401,json:async()=>({detail:'Entre na sua conta'})})));
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 render(<QueryClientProvider client={client}><SessionGate><p>PRIVATE EMPIRE</p></SessionGate></QueryClientProvider>);
 await screen.findByRole('button',{name:'Entrar',exact:true});expect(screen.queryByText('PRIVATE EMPIRE')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Criar uma conta independente'}));
 expect(screen.getByRole('button',{name:'Criar conta e império'})).toBeTruthy();
 expect(screen.getByLabelText('Senha (mínimo 12 caracteres)')).toHaveAttribute('minlength','12');
 client.clear();
});
it.each(['server','network'])('keeps account failures recoverable without presenting login: %s',async failure=>{
 const fetcher=vi.fn(async():Promise<unknown>=>{
  if(failure==='network')throw new TypeError('offline');
  return {ok:false,status:503,json:async()=>({detail:'temporariamente indisponível'})};
 });
 vi.stubGlobal('fetch',fetcher);
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 render(<QueryClientProvider client={client}><SessionGate><p>PRIVATE EMPIRE</p></SessionGate></QueryClientProvider>);
 await screen.findByText('Não foi possível verificar sua sessão.');
 expect(screen.queryByRole('button',{name:'Entrar',exact:true})).toBeNull();
 expect(screen.queryByText('PRIVATE EMPIRE')).toBeNull();
 fetcher.mockImplementation(async()=>({ok:true,status:200,json:async()=>({username:'test'})}));
 fireEvent.click(screen.getByRole('button',{name:'Tentar novamente'}));
 await screen.findByText('PRIVATE EMPIRE');client.clear();
});
it('tells once that the previous empire became extinct, before the new one opens',async()=>{
 let notice:number|null=Date.UTC(2027,0,8,15)/1000;
 const fetcher=vi.fn(async(path:string,_init?:RequestInit)=>{if(path==='/api/auth/extinction-notice')notice=null;return {ok:true,status:200,json:async()=>({username:'test',extinction_notice_at:notice})};});
 vi.stubGlobal('fetch',fetcher);
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 render(<QueryClientProvider client={client}><SessionGate><p>PRIVATE EMPIRE</p></SessionGate></QueryClientProvider>);
 await screen.findByRole('heading',{name:'Seu império anterior foi extinto'});
 expect(screen.getByText(/inatividade em 08\/01\/2027/)).toBeTruthy();expect(screen.queryByText('PRIVATE EMPIRE')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Assumir o novo império'}));
 await screen.findByText('PRIVATE EMPIRE');
 expect(fetcher.mock.calls.filter(([path,init])=>path==='/api/auth/extinction-notice'&&init?.method==='POST')).toHaveLength(1);
 client.clear();
});
