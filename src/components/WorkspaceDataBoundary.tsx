'use client';

import { WorkspaceSkeleton } from './LoadingState';
import { createContext, useCallback, useContext, useEffect, useRef, useState, Suspense } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useStore } from '@/store/useStore';
import { fetchWorkspaceData } from '@/services/supabaseService';
import { workspacePlan, type WorkspacePlan, type WorkspacePeriod, type WorkspacePeriods } from '@/lib/workspaceScope';
import { useWorkspaceOverview } from './WorkspaceOverviewProvider';

type PeriodRequest=(slot:string,range:WorkspacePeriod|undefined)=>void;
const PeriodContext=createContext<PeriodRequest>(()=>{});
export function useWorkspacePeriod(slot:string,range:WorkspacePeriod) {
  const request=useContext(PeriodContext);
  const start=range?.start,end=range?.end;
  useEffect(()=>{request(slot,start&&end?{start,end}:null);return()=>request(slot,undefined);},[request,slot,start,end]);
}
const unavailable=async()=>{throw new Error('Atualize a tela para consultar os dados atuais.');};
function Scope({children,path,organizationId}:{children:React.ReactNode;path:string;organizationId:string}) {
  const params=useSearchParams();
  const user=useStore(state=>state.currentUser);
  const [periods,setPeriods]=useState<WorkspacePeriods>({});
  const requestPeriod=useCallback<PeriodRequest>((slot,range)=>setPeriods(current=>{
    if(JSON.stringify(current[slot])===JSON.stringify(range))return current;
    const next={...current};if(range===undefined)delete next[slot];else next[slot]=range;return next;
  }),[]);
  const planKey=JSON.stringify(workspacePlan(path,new URLSearchParams(params.toString()),organizationId,periods));
  const accessKey = JSON.stringify([user.type, user.role, user.additionalPermissions]);
  const [state,setState]=useState({accessKey:'',key:'',initialized:false,pending:true,error:''});
  const sequence=useRef(0),alive=useRef(false),controller=useRef<AbortController|null>(null);
  const lastFocus=useRef<HTMLElement|null>(null);
  const load=useCallback(async()=>{
    const token=++sequence.current;
    controller.current?.abort();const abort=new AbortController();controller.current=abort;
    const timeout=setTimeout(()=>abort.abort(),25_000);
    setState(previous=>({...previous,pending:true,error:''}));
    try {
      const data=await fetchWorkspaceData(JSON.parse(planKey),user,abort.signal);
      if(alive.current&&sequence.current===token&&useStore.getState().currentUser.id===user.id&&useStore.getState().activeOrganizationId===organizationId){
        useStore.getState().syncWorkspace(data);setState({accessKey,key:planKey,initialized:true,pending:false,error:''});
      }
    } catch(failure){
      const cancelled=abort.signal.aborted;abort.abort();
      if(alive.current&&sequence.current===token)setState(previous=>({...previous,pending:false,error:cancelled?'O carregamento demorou demais. Tente novamente.':failure instanceof Error?failure.message:'Não foi possível carregar esta tela.'}));
      throw failure;
    } finally{clearTimeout(timeout);}
  },[planKey,user,organizationId,accessKey]);
  useEffect(()=>{
    alive.current=true;useStore.setState({refreshWorkspace:load});void load().catch(()=>{});
    return()=>{alive.current=false;controller.current?.abort();if(useStore.getState().refreshWorkspace===load)useStore.setState({refreshWorkspace:unavailable});};
  },[load]);
  const pending=state.pending||state.key!==planKey||state.accessKey!==accessKey;
  const { schedule, attendance, directory: directoryRevision } = useWorkspaceOverview().live;
  const [settlementRevision, setSettlementRevision] = useState(0);
  const shifts = useStore(state => state.shifts);
  useEffect(() => {
    if (path !== '/financeiro' && path !== '/escala') return;
    // Crossing a time boundary does not emit a Realtime event. Ask the server
    // for a fresh projection, keeping any in-progress draft mounted.
    const now = Date.now();
    let next = Infinity;
    for (const item of shifts) {
      const info = item.settlement;
      if (!info || !info.balance || info.review || item.status === 'cancelled') continue;
      const end = Date.parse(item.approvalEndedAt || '');
      const due = Date.parse(item.paymentDueDate + 'T00:00:00-03:00');
      for (const at of [end, due, due + 86_400_000]) if (at > now) next = Math.min(next, at);
    }
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setSettlementRevision(value => value + 1),
      Math.min(next - now + 1000, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [path, shifts]);
  const scheduleRevision = schedule + attendance + settlementRevision;
  const saving = useStore(state => state.saving);
  const applied = useRef({ scheduleRevision, directoryRevision });
  const [syncError, setSyncError] = useState(false);
  // A background read must not make the editor inert, replace a draft or race a foreground save.
  useEffect(() => {
    if (pending || saving || state.error || !state.initialized || !organizationId) return;
    const directory = directoryRevision !== applied.current.directoryRevision;
    const schedule = scheduleRevision !== applied.current.scheduleRevision;
    if (!directory && !schedule) return;
    const plan: WorkspacePlan = JSON.parse(planKey);
    if (!directory && !plan.shifts) return;
    const token = sequence.current;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 25_000);
    let active = true;
    const query = directory ? plan : { ...plan, doctors: false, units: false, sectors: false };
    void fetchWorkspaceData(query, user, abort.signal).then(data => {
      const store = useStore.getState();
      if (!active || token !== sequence.current || store.saving || store.currentUser.id !== user.id
        || store.activeOrganizationId !== organizationId) return;
      if (directory) store.syncWorkspace(data);
      else useStore.setState({ shifts: data.shifts });
      applied.current = { scheduleRevision, directoryRevision };
      setSyncError(false);
    }).catch(() => {
      if (active && token === sequence.current) setSyncError(true);
    }).finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); abort.abort(); };
  }, [scheduleRevision, directoryRevision, organizationId, planKey, pending, saving, state.error, state.initialized, user]);
  useEffect(()=>{
    if(!pending&&!state.error&&lastFocus.current?.isConnected&&document.activeElement===document.body)lastFocus.current.focus({preventScroll:true});
  },[pending,state.error]);
  // Never show another user, company or period while its replacement loads.
  const refreshing = pending && state.initialized && state.key === planKey && state.accessKey === accessKey && !state.error;
  const hidden = (pending && !refreshing) || Boolean(state.error);
  return <PeriodContext.Provider value={requestPeriod}>
    {syncError && !pending && !state.error && <p role="status" className="nv-feedback text-warning">
      Não foi possível atualizar os dados. <button type="button" className="underline" onClick={() => void load().catch(() => {})}>Tentar novamente</button>
    </p>}
    {state.error?<div className="nv-panel space-y-3 p-5"><p role="alert">{state.error}</p><button type="button" className="nv-button-secondary" onClick={()=>void load().catch(()=>{})}>Tentar novamente</button></div>:pending && (refreshing
      ? <span role="status" className="nv-refresh"><span className="sr-only">Atualizando dados…</span></span>
      : <WorkspaceSkeleton path={path}/>)}
    {state.initialized&&<div onFocusCapture={event=>{lastFocus.current=event.target as HTMLElement;}} aria-busy={pending} className="nv-page" aria-hidden={hidden} inert={pending||Boolean(state.error)} style={hidden?{visibility:'hidden',height:0,overflow:'hidden'}:undefined}>{children}</div>}
  </PeriodContext.Provider>;
}
function WorkspaceScope({children}:{children:React.ReactNode}) {
  const path=usePathname(),organizationId=useStore(state=>state.activeOrganizationId),user=useStore(state=>state.currentUser.id);
  return <Scope key={`${user}/${organizationId}/${path}`} path={path} organizationId={organizationId}>{children}</Scope>;
}
export default function WorkspaceDataBoundary({children}:{children:React.ReactNode}){
  return <Suspense fallback={<WorkspaceSkeleton/>}><WorkspaceScope>{children}</WorkspaceScope></Suspense>;
}
