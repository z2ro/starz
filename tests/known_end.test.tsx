import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,render} from '@testing-library/react';
import {QueryClient,QueryClientProvider,focusManager,useQuery} from '@tanstack/react-query';
import {nextEnd,useStateQuery} from '../frontend/src/api/queries';
import type {State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';

const mock=vi.hoisted(()=>({asked:[] as string[],answer:(()=>({})) as ()=>object}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:async(path:string)=>{mock.asked.push(path);return mock.answer();}}));
const START=1_800_000_000;
/** An empire where nothing is under way. */
const quiet=(more:object={}):State=>({...planetSnapshot(),observed_at:START,construction:[],research_domains:{},ships:[],fleets:[],defenses:undefined,...more}) as unknown as State;
function Screen(){useStateQuery();useQuery({queryKey:['universe'],queryFn:async()=>{mock.asked.push('universe');return {};},staleTime:Infinity});return null;}
const mount=()=>render(<QueryClientProvider client={new QueryClient()}><Screen/></QueryClientProvider>),pass=(ms:number)=>act(()=>vi.advanceTimersByTimeAsync(ms)),asked=(what='/api/state')=>mock.asked.filter(path=>path===what).length;
/** The clock of the server goes on with the one of the test. */
const clock=()=>{const from=performance.now();return ()=>START+(performance.now()-from)/1000;};
beforeEach(()=>{vi.useFakeTimers();mock.asked.length=0;});
afterEach(()=>{cleanup();focusManager.setFocused(undefined);vi.useRealTimers();});

it.each<[string,object]>([
 ['work',{construction:[{complete_at:START+4}]}],['research',{research_domains:{civil:{active:true,complete_at:START+4}}}],['defence',{defenses:{queue:[{complete_at:START+4}]}}],
 ['ship',{ships:[{ready_at:START+4}]}],['flight',{fleets:[{status:'TRANSIT',arrival_at:START+4}]}],['flight of a Stargrave',{stargraves:[{arrival_at:START+4}]}],
])('asks the server when the end of a %s comes, and only once',async(_,work)=>{
 const now=clock();mock.answer=()=>quiet({...work,observed_at:now()});mount();await pass(0);expect(asked()).toBe(1);
 await pass(3900);expect(asked()).toBe(1);await pass(200);expect(asked()).toBe(2);expect(asked('universe')).toBe(2);
 // The server names the end still, as with an order that it finishes late: no loop, only the regular question.
 await pass(14000);expect(asked()).toBe(2);await pass(1500);expect(asked()).toBe(3);expect(asked('universe')).toBe(2);
});
it('asks nothing more while nothing is under way, and for an end that is behind or far',async()=>{
 const now=clock();mock.answer=()=>quiet({observed_at:now(),ships:[{ready_at:START-9}],construction:[{complete_at:START+3_000_000}],fleets:[{status:'ARRIVED',arrival_at:START+4}],research_domains:{civil:{active:null,complete_at:START+4}}});
 mount();await pass(0);await pass(44000);expect(asked()).toBe(3);expect(asked('universe')).toBe(1);
});
it('rests in a hidden page',async()=>{
 const now=clock();mock.answer=()=>quiet({observed_at:now(),construction:[{complete_at:START+4}]});mount();await pass(0);focusManager.setFocused(false);await pass(6000);expect(asked()).toBe(1);
});
it('forgets the end that the next answer does not have any more',async()=>{
 let work=[{complete_at:START+4}];const now=clock(),client=new QueryClient();mock.answer=()=>quiet({observed_at:now(),construction:work});render(<QueryClientProvider client={client}><Screen/></QueryClientProvider>);await pass(0);
 work=[];await act(async()=>{await client.refetchQueries({queryKey:['state']});});expect(asked()).toBe(2);await pass(6000);expect(asked()).toBe(2);
});
it('knows the nearest of several ends, and none in a quiet empire',()=>{expect(nextEnd(quiet({construction:[{complete_at:START+9}],ships:[{ready_at:START+5},{ready_at:START}]}))).toBe(START+5);expect(nextEnd(quiet())).toBe(Infinity);});
