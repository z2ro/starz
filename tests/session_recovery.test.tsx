import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {SessionGate} from '../frontend/src/universe/SessionGate';
import {PixelShell} from '../frontend/src/pixel-command/PixelShell';
import {queryClient as ofTheGame} from '../frontend/src/app/queryClient';
import {codeProblem,nameProblem,passwordProblem} from '../frontend/src/universe/session';
import {planetSnapshot} from './fixtures/planetIntegration';
import rawCatalog from './fixtures/fleet-api-catalog.json';
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({})}));

const CODE='ACDE-FGHJ-KMNP-QRTV-WXY3-4679-ACDF',SECRET='senha-muito-secreta',account={username:'zara',empire_id:'e1',extinction_notice_at:null,has_recovery_code:true};
type Answer=[number,unknown];
let answers:Record<string,()=>Answer|Promise<Answer>>,fetcher:ReturnType<typeof vi.fn>,client:QueryClient,said:unknown[][];
// jsdom cannot reload a page, and says so on its own console.
const page=(globalThis as unknown as {jsdom:{virtualConsole:{on:(event:string,listen:(error:Error)=>void)=>void;off:(event:string,listen:(error:Error)=>void)=>void}}}).jsdom.virtualConsole;
let reloads=0;const reloaded=(error:Error)=>{if(error.message.includes('navigation'))reloads++;};
const noSession=():Answer=>[401,{detail:'Entre na sua conta para acessar o império.'}];
beforeEach(()=>{
 answers={'/api/auth/me':noSession};said=[];localStorage.clear();sessionStorage.clear();window.location.hash='';
 fetcher=vi.fn(async(path:string)=>{const [status,body]=await answers[path]();return {ok:status<400,status,json:async()=>body};});vi.stubGlobal('fetch',fetcher);
 for(const level of ['log','info','warn','debug'] as const)vi.spyOn(console,level).mockImplementation((...all)=>{said.push(all);});
 vi.spyOn(console,'error').mockImplementation((...all)=>{said.push(all);});
 reloads=0;page.on('jsdomError',reloaded);
});
afterEach(()=>{page.off('jsdomError',reloaded);cleanup();client.clear();vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();Reflect.deleteProperty(navigator,'clipboard');Reflect.deleteProperty(document,'execCommand');});
/** The options of the game, because a guard may stand only against one of them. */
const open=(game=<p>PRIVATE EMPIRE</p>)=>{client=new QueryClient({defaultOptions:ofTheGame.getDefaultOptions()});return render(<QueryClientProvider client={client}><SessionGate>{game}</SessionGate></QueryClientProvider>);};
const shell=(path='/universe')=><MemoryRouter initialEntries={[path]}><PixelShell state={planetSnapshot()} catalog={rawCatalog}><p>PRIVATE EMPIRE</p></PixelShell></MemoryRouter>;
const type=(label:string|RegExp,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
const press=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
const posts=(path:string)=>fetcher.mock.calls.filter(([url])=>url===path).map(([,init])=>JSON.parse(init.body));
/** Nothing outside the page itself holds a code or a password. */
const kept=()=>[JSON.stringify({...localStorage}),JSON.stringify({...sessionStorage}),window.location.href,document.cookie,JSON.stringify(said),JSON.stringify(client.getQueryCache().getAll().map(q=>q.state)),JSON.stringify(client.getMutationCache().getAll().map(m=>m.state)),fetcher.mock.calls.map(([url])=>url).join()].join('\n');

it('greets in Portuguese before an account is there',async()=>{open();expect(await screen.findByText('UNIVERSO PERSISTENTE')).toBeVisible();expect(screen.queryByText(/PERSISTENT UNIVERSE/i)).toBeNull();});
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
 fireEvent.click(screen.getByLabelText('Guardei o código'));expect(go).toBeEnabled();expect(reloads).toBe(0);fireEvent.click(go);expect(window.location.hash).toBe('#/universe');await vi.waitFor(()=>expect(reloads).toBe(1));
 expect(kept()).not.toContain(CODE);expect(kept()).not.toContain(SECRET);
});
it('keeps the code on the screen past the time of the next checks of the session',async()=>{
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
const lost:[string,()=>Answer][]=[['no answer',()=>{throw new TypeError('Failed to fetch');}],['a failure of a proxy',()=>[502,{}]],['an answer cut short',()=>[200,{}]]];
it.each(lost)('says what to do about the code when a registration, a recovery or a new code ends in %s, and does not repeat it',async(_,answer)=>{
 answers['/api/auth/register']=answers['/api/auth/recover']=answers['/api/auth/recovery-code']=answer;open();await screen.findByRole('button',{name:'Entrar'});
 press('Criar uma conta independente');type('Comandante','zara');type(/^Senha/,SECRET);press('Criar conta e império');
 expect(await screen.findByRole('alert')).toHaveTextContent('O servidor não respondeu. A conta pode já existir: entre e faça outro código em “Código de recuperação”.');expect(posts('/api/auth/register')).toHaveLength(1);
 press('Já tenho conta');press('Esqueci a senha');type('Código de recuperação',CODE);type(/^Senha nova/,SECRET);press('Trocar a senha e entrar');
 expect(await screen.findByRole('alert')).toHaveTextContent('O servidor não respondeu. A senha pode já ter mudado: entre com a nova e faça outro código em “Código de recuperação”.');expect(posts('/api/auth/recover')).toHaveLength(1);
 expect(window.location.hash).toBe('');cleanup();
 await openForm();press('Gerar código novo');
 expect(await screen.findByRole('alert')).toHaveTextContent('O servidor não respondeu. O código anterior pode já não valer: faça outro em “Código de recuperação”.');expect(posts('/api/auth/recovery-code')).toHaveLength(1);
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
it('does not remind when the server says nothing of a code',async()=>{
 answers['/api/auth/me']=()=>[200,{...account,has_recovery_code:undefined}];open(shell());await screen.findByText('PRIVATE EMPIRE');expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();
});
it('keeps the reminder closed after a login of an account that has a code',async()=>{
 const without={...account,has_recovery_code:false};answers['/api/auth/me']=()=>[200,without];open(shell());await screen.findByText(/Conta sem código de recuperação/);press('Fechar o aviso do código');cleanup();
 answers['/api/auth/me']=noSession;answers['/api/auth/login']=()=>[200,account];open();await screen.findByRole('button',{name:'Entrar'});type('Comandante','zara');type(/^Senha/,SECRET);press('Entrar');await vi.waitFor(()=>expect(reloads).toBe(1));cleanup();
 answers['/api/auth/me']=()=>[200,without];open(shell());await screen.findByText('PRIVATE EMPIRE');expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();
});
it('reminds, closes the reminder and logs in where the browser refuses its storage',async()=>{
 for(const method of ['getItem','setItem','removeItem'] as const)vi.spyOn(Storage.prototype,method).mockImplementation(()=>{throw new DOMException('refused','SecurityError');});
 const without={...account,has_recovery_code:false};answers['/api/auth/me']=()=>[200,without];open(shell());await screen.findByText(/Conta sem código de recuperação/);press('Fechar o aviso do código');expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();cleanup();
 answers['/api/auth/me']=noSession;answers['/api/auth/login']=()=>[200,without];open();await screen.findByRole('button',{name:'Entrar'});type('Comandante','zara');type(/^Senha/,SECRET);press('Entrar');await vi.waitFor(()=>expect(reloads).toBe(1));expect(screen.queryByRole('alert')).toBeNull();
});
it('takes the code and the password of a recovery off the form when it is left, and hides the next one',async()=>{
 open();await screen.findByRole('button',{name:'Entrar'});type(/^Senha/,SECRET);press('Criar uma conta independente');expect(screen.getByLabelText(/^Senha/)).toHaveValue(SECRET);press('Já tenho conta');
 press('Esqueci a senha');type('Código de recuperação',CODE);type(/^Senha nova/,SECRET);press('Mostrar senha');press('Voltar');expect(screen.getByLabelText(/^Senha/)).toHaveValue('');
 press('Esqueci a senha');expect(screen.getByLabelText('Código de recuperação')).toHaveValue('');expect(screen.getByLabelText(/^Senha nova/)).toHaveValue('');expect(screen.getByLabelText(/^Senha nova/)).toHaveAttribute('type','password');
});
it('says nothing of the session before the first check answers',async()=>{
 const first=later();answers['/api/auth/me']=()=>first.promise;open();expect(screen.getByText('Conectando ao universo…')).toBeTruthy();expect(screen.queryByRole('alert')).toBeNull();expect(screen.queryByRole('button')).toBeNull();
 await first.answer([200,account]);await screen.findByText('PRIVATE EMPIRE');
});

// The session belongs to the browser: another tab changes the account under an open page.
const other={...account,username:'yuri',empire_id:'e2'},is=(who:typeof account)=>():Answer=>[200,who];
const extinct=(who:typeof account)=>({...who,extinction_notice_at:1800000000}) as unknown as typeof account;
const asked=()=>fetcher.mock.calls.filter(([url])=>url==='/api/auth/me').length;
const silent:[string,()=>Answer][]=[['no network',()=>{throw new TypeError('Failed to fetch');}],['an error of the server',()=>[503,{detail:'temporariamente indisponível'}]]];
const check=()=>act(async()=>{await vi.advanceTimersByTimeAsync(31000);});
const later=()=>{let answer!:(answer:Answer)=>void;const promise=new Promise<Answer>(resolve=>{answer=resolve;});return {promise,answer:(a:Answer)=>act(async()=>{answer(a);await promise;})};};
/** The form for a new code, opened by zara, with a password in it. */
async function openForm(){answers['/api/auth/me']=is(account);open(shell());fireEvent.click(await screen.findByRole('button',{name:'Código de recuperação'}));type('Senha atual',SECRET);}
async function openCode(entering:boolean){
 if(entering){
  answers['/api/auth/me']=noSession;answers['/api/auth/register']=()=>{answers['/api/auth/me']=is(account);return [200,{...account,recovery_code:CODE}];};open(shell());await screen.findByRole('button',{name:'Entrar'});
  press('Criar uma conta independente');type('Comandante','zara');type(/^Senha/,SECRET);press('Criar conta e império');
 }else{answers['/api/auth/recovery-code']=()=>[200,{recovery_code:CODE}];await openForm();press('Gerar código novo');}
 await screen.findByRole('heading',{name:'Seu código de recuperação'});
}
const noForm=()=>{expect(screen.queryByLabelText('Senha atual')).toBeNull();expect(document.body.innerHTML).not.toContain(SECRET);};
const noCode=()=>{expect(document.querySelector('code')).toBeNull();expect(document.body.textContent).not.toContain(CODE);expect(kept()).not.toContain(CODE);};

it('closes the form of an account when another one is in, and does not open it again',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});await openForm();press('Mostrar senha');
 answers['/api/auth/me']=is(other);await check();expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();noForm();
 answers['/api/auth/me']=is(account);await check();expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();noForm();
});
it('closes the form when the session ends, and opens the game for the next account',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});await openForm();
 answers['/api/auth/me']=noSession;await check();expect(screen.getByRole('button',{name:'Entrar'})).toBeTruthy();expect(screen.getByLabelText(/^Senha/)).toHaveValue('');noForm();
 answers['/api/auth/me']=is(account);await check();expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();noForm();
});
it.each(silent)('leaves the form and what was typed after %s',async(_,answer)=>{
 vi.useFakeTimers({shouldAdvanceTime:true});await openForm();answers['/api/auth/me']=answer;await check();expect(screen.getByLabelText('Senha atual')).toHaveValue(SECRET);
 press('Gerar código novo');expect(await screen.findByRole('alert')).toHaveTextContent('O servidor não respondeu. Tente de novo.');expect(posts('/api/auth/recovery-code')).toHaveLength(0);
});
it('sends no password for another account that came in since the last check',async()=>{
 await openForm();answers['/api/auth/me']=is(other);press('Gerar código novo');
 await screen.findByText('PRIVATE EMPIRE');expect(posts('/api/auth/recovery-code')).toHaveLength(0);noForm();
});
it.each([['another account',is(other),'PRIVATE EMPIRE'],['no session',noSession,'Acessar seu império']])('shows no code when the answer meets %s',async(_,next,page)=>{
 answers['/api/auth/recovery-code']=()=>{answers['/api/auth/me']=next;return [200,{recovery_code:CODE}];};
 await openForm();press('Gerar código novo');await screen.findByText(page);noCode();noForm();
});
it('shows no code when nobody can say whose it is, and says what to do',async()=>{
 answers['/api/auth/recovery-code']=()=>{answers['/api/auth/me']=silent[0][1];return [200,{recovery_code:CODE}];};
 await openForm();press('Gerar código novo');expect(await screen.findByRole('alert')).toHaveTextContent(/faça outro em “Código de recuperação”/);noCode();
});
it('shows no code when another account was in while the request ran, even if the first one is back',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});const code=later();answers['/api/auth/recovery-code']=()=>code.promise;
 await openForm();press('Gerar código novo');await vi.waitFor(()=>expect(posts('/api/auth/recovery-code')).toHaveLength(1));
 answers['/api/auth/me']=is(other);await check();expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();
 answers['/api/auth/me']=is(account);await code.answer([200,{recovery_code:CODE}]);await check();expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();noCode();
});
it.each([['a registration',true],['the game',false]])('takes the code of %s away when another account is in, and does not bring it back',async(_,entering)=>{
 vi.useFakeTimers({shouldAdvanceTime:true});await openCode(entering);
 answers['/api/auth/me']=is(other);await check();expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();noCode();
 answers['/api/auth/me']=is(account);await check();expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();noCode();
});
it.each([['a registration',true],['the game',false]])('takes the code of %s away when the session ends',async(_,entering)=>{
 vi.useFakeTimers({shouldAdvanceTime:true});await openCode(entering);
 answers['/api/auth/me']=noSession;await check();expect(screen.getByRole('heading',{name:'Acessar seu império'})).toBeTruthy();noCode();
});
it.each(silent)('leaves the code after %s',async(_,answer)=>{
 vi.useFakeTimers({shouldAdvanceTime:true});await openCode(true);answers['/api/auth/me']=answer;await check();await check();expect(document.querySelector('code')).toHaveTextContent(CODE);
 answers['/api/auth/me']=is(account);await check();expect(document.querySelector('code')).toHaveTextContent(CODE);
});
it('leaves the code when a check from before the registration answers late',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});answers['/api/auth/me']=noSession;open(shell());await screen.findByRole('button',{name:'Entrar'});
 const old=later();answers['/api/auth/me']=()=>old.promise;await check();
 answers['/api/auth/register']=()=>{answers['/api/auth/me']=is(account);return [200,{...account,recovery_code:CODE}];};
 press('Criar uma conta independente');type('Comandante','zara');type(/^Senha/,SECRET);press('Criar conta e império');await screen.findByRole('heading',{name:'Seu código de recuperação'});
 await old.answer(noSession());await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});expect(document.querySelector('code')).toHaveTextContent(CODE);
});
it('leaves the code when the empire is extinct, and tells of it after the code is kept',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});await openCode(false);answers['/api/auth/me']=is(extinct(account));await check();expect(document.querySelector('code')).toHaveTextContent(CODE);
 fireEvent.click(screen.getByLabelText('Guardei o código'));press('Voltar ao jogo');expect(screen.getByRole('heading',{name:'Seu império anterior foi extinto'})).toBeTruthy();noCode();
});
it('does not let the form close while a new code is on its way',async()=>{
 const code=later();answers['/api/auth/recovery-code']=()=>code.promise;await openForm();press('Gerar código novo');await vi.waitFor(()=>expect(posts('/api/auth/recovery-code')).toHaveLength(1));
 press('Voltar ao jogo');await code.answer([200,{recovery_code:CODE}]);await screen.findByRole('heading',{name:'Seu código de recuperação'});expect(document.querySelector('code')).toHaveTextContent(CODE);
});
it('checks at once who is in when the form is closed',async()=>{
 await openForm();answers['/api/auth/me']=noSession;press('Voltar ao jogo');await screen.findByRole('button',{name:'Entrar'});noForm();
});
it('reminds another account although the one before closed its reminder',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});const without=(who:typeof account)=>is({...who,has_recovery_code:false});
 answers['/api/auth/me']=without(account);open(shell());await screen.findByText(/Conta sem código de recuperação/);press('Fechar o aviso do código');expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();
 answers['/api/auth/me']=without(other);await check();expect(screen.getByText(/Conta sem código de recuperação/)).toBeTruthy();
 answers['/api/auth/me']=without(account);await check();expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();
});
it.each([['a code',()=>openCode(false)],['a form',openForm]])('checks at once when the player comes back to %s of one account',async(_,show)=>{
 await show();answers['/api/auth/me']=is(other);act(()=>{document.dispatchEvent(new Event('visibilitychange',{bubbles:true}));});await screen.findByText('PRIVATE EMPIRE');noCode();noForm();
});
it('keeps the login form, what was typed and what it says through the checks, until an account is in',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});answers['/api/auth/register']=lost[0][1];open();await screen.findByRole('button',{name:'Entrar'});
 press('Criar uma conta independente');type('Comandante','zara');type(/^Senha/,SECRET);press('Criar conta e império');await screen.findByRole('alert');
 await check();answers['/api/auth/me']=silent[0][1];await check();expect(screen.getByRole('alert')).toHaveTextContent(/A conta pode já existir/);expect(screen.getByLabelText('Comandante')).toHaveValue('zara');expect(screen.getByLabelText(/^Senha/)).toHaveValue(SECRET);
 answers['/api/auth/me']=is(other);await check();expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();expect(document.querySelector('form')).toBeNull();
});
it('closes the notice of an extinct empire only for the account that read it',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});
 answers['/api/auth/me']=is(extinct(account));answers['/api/auth/extinction-notice']=()=>[409,{detail:'Recusado.'}];
 open();await screen.findByText('COMANDANTE zara');press('Assumir o novo império');await screen.findByText('Recusado.');expect(fetcher.mock.calls.filter(([url])=>url==='/api/auth/extinction-notice')).toHaveLength(1);
 answers['/api/auth/me']=is(extinct(other));press('Assumir o novo império');await screen.findByText('COMANDANTE yuri');
 expect(fetcher.mock.calls.filter(([url])=>url==='/api/auth/extinction-notice')).toHaveLength(1);expect(screen.queryByText('Recusado.')).toBeNull();expect(screen.getByRole('button',{name:'Assumir o novo império'})).toBeEnabled();
});
it('asks once to close the notice of an extinct empire for a double click, and opens the game at once',async()=>{
 const answer=later(),closes=()=>fetcher.mock.calls.filter(([url])=>url==='/api/auth/extinction-notice');answers['/api/auth/me']=is(extinct(account));answers['/api/auth/extinction-notice']=()=>answer.promise;
 open();const button=await screen.findByRole('button',{name:'Assumir o novo império'});fireEvent.click(button);fireEvent.click(button);await vi.waitFor(()=>expect(closes().length).toBeGreaterThan(0));await act(async()=>{await new Promise(done=>setTimeout(done,50));});expect(closes()).toHaveLength(1);
 answers['/api/auth/me']=is(account);await answer.answer([200,{}]);await screen.findByText('PRIVATE EMPIRE');
});
it('tells of the extinct empire before the form for a new code',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});await openForm();
 answers['/api/auth/me']=is(extinct(account));await check();expect(screen.getByRole('heading',{name:'Seu império anterior foi extinto'})).toBeTruthy();noForm();
});
it('does not remind of the code that was just made, before the next check',async()=>{
 const without={...account,has_recovery_code:false};answers['/api/auth/me']=is(without);answers['/api/auth/recovery-code']=()=>{answers['/api/auth/me']=is(account);return [200,{recovery_code:CODE}];};
 open(shell());await screen.findByText(/Conta sem código de recuperação/);press('Fazer código');type('Senha atual',SECRET);press('Gerar código novo');
 await screen.findByRole('heading',{name:'Seu código de recuperação'});const checks=asked();
 fireEvent.click(screen.getByLabelText('Guardei o código'));press('Voltar ao jogo');expect(screen.getByText('PRIVATE EMPIRE')).toBeTruthy();expect(screen.queryByText(/Conta sem código de recuperação/)).toBeNull();expect(asked()).toBe(checks);
});
it.each(silent)('says over the game that the session could not be checked after %s, and opens it again',async(_,answer)=>{
 vi.useFakeTimers({shouldAdvanceTime:true});answers['/api/auth/me']=is(account);open();await screen.findByText('PRIVATE EMPIRE');
 answers['/api/auth/me']=answer;const checks=asked();await act(async()=>{await vi.advanceTimersByTimeAsync(30500);});expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível verificar sua sessão.');expect(screen.queryByText('PRIVATE EMPIRE')).toBeNull();expect(asked()).toBe(checks+1);
 answers['/api/auth/me']=is(account);press('Tentar novamente');await screen.findByText('PRIVATE EMPIRE');expect(screen.queryByRole('alert')).toBeNull();
});
it('sends a registration once for a double click',async()=>{
 const answer=later();answers['/api/auth/register']=()=>answer.promise;open();await screen.findByRole('button',{name:'Entrar'});press('Criar uma conta independente');type('Comandante','zara');type(/^Senha/,SECRET);
 const button=screen.getByRole('button',{name:'Criar conta e império'});fireEvent.click(button);fireEvent.click(button);await vi.waitFor(()=>expect(posts('/api/auth/register').length).toBeGreaterThan(0));expect(button).toBeDisabled();expect(posts('/api/auth/register')).toHaveLength(1);
});
it('asks for a new code once for a double click, with the password hidden again',async()=>{
 const answer=later();answers['/api/auth/recovery-code']=()=>answer.promise;await openForm();press('Mostrar senha');expect(screen.getByLabelText('Senha atual')).toHaveAttribute('type','text');
 const button=screen.getByRole('button',{name:'Gerar código novo'});fireEvent.click(button);fireEvent.click(button);expect(screen.getByLabelText('Senha atual')).toHaveAttribute('type','password');
 await vi.waitFor(()=>expect(posts('/api/auth/recovery-code').length).toBeGreaterThan(0));await act(async()=>{await new Promise(done=>setTimeout(done,50));});expect(posts('/api/auth/recovery-code')).toHaveLength(1);
});
it('sends no current password that is longer than the server takes',async()=>{
 answers['/api/auth/recovery-code']=()=>[403,{detail:'Senha incorreta.'}];await openForm();type('Senha atual','x'.repeat(129));press('Gerar código novo');expect(screen.getByRole('alert')).toHaveTextContent(/no máximo 128/);expect(posts('/api/auth/recovery-code')).toHaveLength(0);
 type('Senha atual','🚀'.repeat(128));press('Gerar código novo');await screen.findByText('Senha incorreta.');expect(posts('/api/auth/recovery-code')).toHaveLength(1);
});
