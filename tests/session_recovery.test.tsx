import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {SessionGate} from '../frontend/src/universe/SessionGate';
import {PixelShell} from '../frontend/src/pixel-command/PixelShell';
import {codeProblem,nameProblem,passwordProblem} from '../frontend/src/universe/session';
import {planetSnapshot} from './fixtures/planetIntegration';
import rawCatalog from './fixtures/fleet-api-catalog.json';
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({})}));

const CODE='ACDE-FGHJ-KMNP-QRTV-WXY3-4679-ACDF',SECRET='senha-muito-secreta',account={username:'zara',empire_id:'e1',extinction_notice_at:null,has_recovery_code:true};
type Answer=[number,unknown];
let answers:Record<string,()=>Answer|Promise<Answer>>,fetcher:ReturnType<typeof vi.fn>,client:QueryClient,said:unknown[][];
const noSession=():Answer=>[401,{detail:'Entre na sua conta para acessar o império.'}];
beforeEach(()=>{
 answers={'/api/auth/me':noSession};said=[];localStorage.clear();sessionStorage.clear();window.location.hash='';
 fetcher=vi.fn(async(path:string)=>{const [status,body]=await answers[path]();return {ok:status<400,status,json:async()=>body};});vi.stubGlobal('fetch',fetcher);
 for(const level of ['log','info','warn','debug'] as const)vi.spyOn(console,level).mockImplementation((...all)=>{said.push(all);});
 // jsdom cannot reload a page and says so here.
 vi.spyOn(console,'error').mockImplementation((...all)=>{if(!String(all[0]).includes('Not implemented: navigation'))said.push(all);});
});
afterEach(()=>{cleanup();client.clear();vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();Reflect.deleteProperty(navigator,'clipboard');Reflect.deleteProperty(document,'execCommand');});
const open=(game=<p>PRIVATE EMPIRE</p>)=>{client=new QueryClient({defaultOptions:{queries:{retry:false}}});return render(<QueryClientProvider client={client}><SessionGate>{game}</SessionGate></QueryClientProvider>);};
const shell=(path='/universe')=><MemoryRouter initialEntries={[path]}><PixelShell state={planetSnapshot()} catalog={rawCatalog}><p>PRIVATE EMPIRE</p></PixelShell></MemoryRouter>;
const type=(label:string|RegExp,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
const press=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
const posts=(path:string)=>fetcher.mock.calls.filter(([url])=>url===path).map(([,init])=>JSON.parse(init.body));
/** Nothing outside the page itself holds a code or a password. */
const kept=()=>[JSON.stringify({...localStorage}),JSON.stringify({...sessionStorage}),window.location.href,document.cookie,JSON.stringify(said),JSON.stringify(client.getQueryCache().getAll().map(q=>q.state)),JSON.stringify(client.getMutationCache().getAll().map(m=>m.state)),fetcher.mock.calls.map(([url])=>url).join()].join('\n');

it('shows the code of a new account once and opens the game only after it is kept',async()=>{
 answers['/api/auth/register']=()=>{answers['/api/auth/me']=()=>[200,account];return [200,{...account,recovery_code:CODE}];};
 open();await screen.findByRole('button',{name:'Entrar'});press('Criar uma conta independente');
 type('Comandante',' Zara ');type(/^Senha/,SECRET);expect(screen.getByLabelText(/^Senha/)).toHaveAttribute('autocomplete','new-password');press('Criar conta e império');
 await screen.findByRole('heading',{name:'Seu código de recuperação'});
 expect(posts('/api/auth/register')).toEqual([{username:'Zara',password:SECRET}]);
 expect(document.querySelector('code')).toHaveTextContent(CODE);expect(screen.getByText('Ele não aparece de novo.')).toBeTruthy();
 expect(screen.getByText(/peça ao administrador/)).toBeTruthy();expect(screen.getByText(/abra o jogo e faça outro/)).toBeTruthy();
 expect(screen.queryByText('PRIVATE EMPIRE')).toBeNull();expect(document.querySelector('input[type=password]')).toBeNull();
 const go=screen.getByRole('button',{name:'Entrar no jogo'});expect(go).toBeDisabled();fireEvent.submit(document.querySelector('form')!);expect(window.location.hash).toBe('');
 fireEvent.click(screen.getByLabelText('Guardei o código'));expect(go).toBeEnabled();fireEvent.click(go);expect(window.location.hash).toBe('#/universe');
 expect(kept()).not.toContain(CODE);expect(kept()).not.toContain(SECRET);
});
it('keeps the code on the screen while the check of the session goes on',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});
 answers['/api/auth/register']=()=>{answers['/api/auth/me']=()=>[200,account];return [200,{...account,recovery_code:CODE}];};
 open();await screen.findByRole('button',{name:'Entrar'});press('Criar uma conta independente');type('Comandante','zara');type(/^Senha/,SECRET);press('Criar conta e império');
 await screen.findByRole('heading',{name:'Seu código de recuperação'});await act(async()=>{await vi.advanceTimersByTimeAsync(95000);});
 expect(document.querySelector('code')).toHaveTextContent(CODE);expect(screen.queryByText('PRIVATE EMPIRE')).toBeNull();expect(posts('/api/auth/register')).toHaveLength(1);
});
it.each([['the clipboard',true,true],['the old way without HTTPS',false,true],['nothing',false,false]])('copies the code with %s and says what happened',async(_,clipboard,old)=>{
 const write=vi.fn(async()=>undefined),exec=vi.fn(()=>{expect(getSelection()?.toString()).toBe(CODE);return old;});
 if(clipboard)Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:write}});
 Object.defineProperty(document,'execCommand',{configurable:true,value:exec});
 answers['/api/auth/register']=()=>[200,{...account,recovery_code:CODE}];
 open();await screen.findByRole('button',{name:'Entrar'});press('Criar uma conta independente');type('Comandante','zara');type(/^Senha/,SECRET);press('Criar conta e império');
 await screen.findByRole('button',{name:'Copiar código'});press('Copiar código');
 await screen.findByText(old?'Código copiado.':'Não foi possível copiar: anote o código.');
 if(clipboard){expect(write).toHaveBeenCalledWith(CODE);expect(exec).not.toHaveBeenCalled();}else expect(exec).toHaveBeenCalledWith('copy');
});
it('brings a lost account back with its code and shows the next one',async()=>{
 answers['/api/auth/recover']=()=>[401,{detail:'Nome ou código de recuperação inválido.'}];
 open();await screen.findByRole('button',{name:'Entrar'});type(/^Senha/,'a-senha-que-esqueci');press('Esqueci a senha');
 const password=screen.getByLabelText(/^Senha nova/);expect(password).toHaveValue('');expect(password).toHaveAttribute('autocomplete','new-password');expect(password).toHaveAttribute('type','password');
 expect(screen.getByLabelText('Comandante')).toHaveAttribute('autocomplete','username');expect(screen.getByLabelText('Código de recuperação')).toHaveAttribute('autocomplete','off');
 expect(screen.getByText('Não tenho o código')).toBeTruthy();expect(screen.getByText(/Peça ao administrador do servidor uma senha provisória/)).toBeTruthy();
 type('Comandante','zara');type('Código de recuperação','errado');type(/^Senha nova/,SECRET);press('Mostrar senha');expect(password).toHaveAttribute('type','text');
 press('Trocar a senha e entrar');expect(password).toHaveAttribute('type','password');
 expect(await screen.findByRole('alert')).toHaveTextContent('Nome ou código de recuperação inválido.');
 answers['/api/auth/recover']=()=>[200,{...account,recovery_code:CODE}];type('Código de recuperação','aaaa bbbb');press('Trocar a senha e entrar');
 await screen.findByRole('heading',{name:'Seu código de recuperação'});expect(document.querySelector('code')).toHaveTextContent(CODE);
 expect(posts('/api/auth/recover')).toEqual([{username:'zara',code:'errado',password:SECRET},{username:'zara',code:'aaaa bbbb',password:SECRET}]);
 expect(kept()).not.toContain(CODE);expect(kept()).not.toContain(SECRET);
});
it('checks the fields before a request and says in plain words what is wrong',async()=>{
 open();await screen.findByRole('button',{name:'Entrar'});
 const alert=(text:RegExp)=>expect(screen.getByRole('alert')).toHaveTextContent(text);
 type('Comandante','zé');press('Entrar');alert(/3 a 24 letras/);
 type('Comandante','zara');type(/^Senha/,'curta');press('Entrar');alert(/pelo menos 12/);
 type(/^Senha/,'x'.repeat(129));press('Entrar');alert(/no máximo 128/);
 press('Esqueci a senha');expect(screen.queryByRole('alert')).toBeNull();type(/^Senha nova/,SECRET);press('Trocar a senha e entrar');alert(/Digite o código/);
 expect(fetcher.mock.calls.every(([url])=>url==='/api/auth/me')).toBe(true);
});
it('counts the characters as the server does',()=>{
 expect([nameProblem('abc'),nameProblem('a'.repeat(24)),passwordProblem('x'.repeat(12)),passwordProblem('🚀'.repeat(128)),codeProblem('x')]).toEqual(['','','','','']);
 for(const wrong of ['ab','1abc','a'.repeat(25),'a b c','joão'])expect(nameProblem(wrong)).toMatch(/3 a 24/);
 expect(passwordProblem('🚀'.repeat(11))).toMatch(/pelo menos 12/);expect(codeProblem('  ')).toMatch(/Digite/);expect(codeProblem('x'.repeat(129))).toMatch(/longo demais/);
});
it.each([[429,'Muitas tentativas; aguarde um minuto.'],[409,'O universo não tem planeta livre.']])('shows a %s as the server says it, and asks only once',async(status,detail)=>{
 answers['/api/auth/recover']=()=>[status,{detail}];open();await screen.findByRole('button',{name:'Entrar'});press('Esqueci a senha');
 type('Comandante','zara');type('Código de recuperação',CODE);type(/^Senha nova/,SECRET);press('Trocar a senha e entrar');
 expect(await screen.findByRole('alert')).toHaveTextContent(detail);expect(posts('/api/auth/recover')).toHaveLength(1);
});
it('does not repeat a recovery whose answer was lost, and says that it may have worked',async()=>{
 answers['/api/auth/recover']=()=>{throw new TypeError('Failed to fetch');};open();await screen.findByRole('button',{name:'Entrar'});press('Esqueci a senha');
 type('Comandante','zara');type('Código de recuperação',CODE);type(/^Senha nova/,SECRET);press('Trocar a senha e entrar');
 expect(await screen.findByRole('alert')).toHaveTextContent('O servidor não respondeu. A senha pode já ter mudado: tente entrar com a nova.');expect(posts('/api/auth/recover')).toHaveLength(1);
});
it('makes a new code from the bar and from the menu of a phone, with the current password',async()=>{
 answers['/api/auth/me']=()=>[200,account];answers['/api/auth/recovery-code']=()=>[403,{detail:'Senha incorreta.'}];
 open(shell());const nav=await screen.findByRole('navigation',{name:'Navegação principal'});
 fireEvent.click(screen.getByRole('button',{name:'Todos os setores'}));fireEvent.click(within(screen.getByRole('dialog',{name:'Setores do império'})).getByRole('button',{name:'Código de recuperação'}));
 expect(screen.getByText(/o anterior deixa de valer/)).toBeTruthy();expect(screen.getByLabelText('Senha atual')).toHaveAttribute('autocomplete','current-password');
 press('Voltar ao jogo');await screen.findByText('PRIVATE EMPIRE');expect(nav.isConnected).toBe(false);
 fireEvent.click(within(screen.getByRole('navigation',{name:'Navegação principal'})).getByRole('button',{name:'Código de recuperação'}));
 press('Gerar código novo');expect(screen.getByRole('alert')).toHaveTextContent('Digite a senha atual.');expect(posts('/api/auth/recovery-code')).toHaveLength(0);
 type('Senha atual','errada');press('Gerar código novo');expect(await screen.findByText('Senha incorreta.')).toBeTruthy();
 answers['/api/auth/recovery-code']=()=>[200,{recovery_code:CODE}];type('Senha atual',SECRET);press('Gerar código novo');
 await screen.findByRole('heading',{name:'Seu código de recuperação'});expect(document.querySelector('code')).toHaveTextContent(CODE);expect(kept()).not.toContain(CODE);
 fireEvent.click(screen.getByLabelText('Guardei o código'));press('Voltar ao jogo');await screen.findByText('PRIVATE EMPIRE');
 expect(document.body.textContent).not.toContain(CODE);expect(kept()).not.toContain(CODE);expect(kept()).not.toContain(SECRET);
});
it('reminds an account without a code on the first screen until it is closed, and again after a login',async()=>{
 const without={...account,has_recovery_code:false};answers['/api/auth/me']=()=>[200,without];
 open(shell('/research'));await screen.findByText('PRIVATE EMPIRE');expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();cleanup();
 open(shell());expect(await screen.findByText(/Conta sem código de recuperação/)).toHaveTextContent('trocar a senha');press('Fechar o aviso do código');expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();cleanup();
 open(shell());await screen.findByText('PRIVATE EMPIRE');expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();cleanup();
 answers['/api/auth/me']=noSession;answers['/api/auth/login']=()=>[200,without];
 open();await screen.findByRole('button',{name:'Entrar'});type('Comandante','zara');type(/^Senha/,SECRET);press('Entrar');await vi.waitFor(()=>expect(window.location.hash).toBe('#/universe'));cleanup();
 answers['/api/auth/me']=()=>[200,without];open(shell());await screen.findByText(/Conta sem código de recuperação/);press('Fazer código');expect(screen.getByLabelText('Senha atual')).toBeTruthy();
});
it('does not remind an account that has a code',async()=>{
 answers['/api/auth/me']=()=>[200,account];open(shell());await screen.findByText('PRIVATE EMPIRE');expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();
});
