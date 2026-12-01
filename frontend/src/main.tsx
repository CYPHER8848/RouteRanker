import RouteGroupChart from './RouteGroupChart';
import {Bookmark,BookmarkCheck,Map,ListOrdered,Layers,History,CalendarDays,GitBranch} from 'lucide-react';
import AnalysisSwitch from './AnalysisSwitch';
import WorkspaceBoundary from './WorkspaceBoundary';
import {MapSkeleton,RouteListSkeleton,WorkspaceSkeleton} from './RouteSkeleton';
import RouteBrief from './RouteBrief';
import {GitCompareArrows, Files, Clock3, ChartNoAxesCombined, MapPinned, Sparkles, SlidersHorizontal, Radio, RefreshCw, ListFilter} from 'lucide-react';
import React,{useState,useEffect,useRef,useCallback,lazy,Suspense} from 'react';
import{createRoot}from'react-dom/client';
import{ResponsiveContainer,LineChart,Line,XAxis,YAxis,Tooltip,CartesianGrid}from'recharts';
import './style.css';
import './theme.css';
import './workspace.css';
import {Metrics,ForecastCard,ScenarioCard,ModelEvaluation} from './PlanningCards';
import Table from './DataTable';
import type {Vehicle} from './LiveService';
const LiveService=lazy(()=>import('./LiveService'));
const CompareResults=lazy(()=>import('./CompareResults'));
const PilotWorkspace=lazy(()=>import('./PilotWorkspace'));
const HourlyBenchmark=lazy(()=>import('./PilotWorkspace').then(module=>({default:module.HourlyBenchmark})));
const ModeledRanking=lazy(()=>import('./ModeledRanking'));
const ModelExperiments=lazy(()=>import('./ModelExperiments'));
const ForecastLab=lazy(()=>import('./ForecastLab'));
const MonitorBoard=lazy(()=>import('./MonitorBoard'));
const NetworkAudit=lazy(()=>import('./NetworkAudit'));
const RouteDesign=lazy(()=>import('./RouteDesign'));
const Timetable=lazy(()=>import('./Timetable'));
const HourlyDemand=lazy(()=>import('./HourlyDemand'));
const NetworkMap=lazy(()=>import('./NetworkMap'));
const EvaluationEvidence=lazy(()=>import('./EvaluationEvidence'));
const CapabilityPanel=lazy(()=>import('./CapabilityPanel'));
type Row=Record<string,any>;
const workspaceTabs = [
  ['Overview', 'Route review'], ['Forecasts', 'Forecast'], ['Timetable', 'Timetable'], ['Scenarios', 'Scenarios'], ['Live service', 'Live service'], ['Network audit', 'Route audit'], ['Route groups', 'Clustering'],
];
const evidenceTabs = ['Review priorities', 'Route detail', 'Replay'];
const pageLabels = Object.fromEntries([...workspaceTabs, ...evidenceTabs.map(page => [page, page]), ['Compare routes', 'Compare routes']]);
const navigation = [
  {label: 'Monitor', icon: Radio, pages: ['Overview', 'Live service', 'Timetable']},
  {label: 'Plan', icon: CalendarDays, pages: ['Forecasts', 'Compare routes', 'Route groups']},
  {label: 'Evidence', icon: Files, pages: ['Network audit', ...evidenceTabs]},
];

async function api(path:string,body?:Row){
 const r=await fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:undefined);
 if(!r.headers.get('content-type')?.includes('application/json'))throw Error('The service did not respond as expected. Please retry.');
 const d=await r.json();
 if(!r.ok)throw Error(typeof d.detail==='string'?d.detail:'This request could not be completed. Check your selection and retry.');
 return d;
}
const shared=new URLSearchParams(window.location.search);
const legacyPilotLink=shared.get('view')==='Pilot';
const legacyRidershipLink=shared.get('view')==='Timetable'&&shared.get('planning')==='demand';
function App(){const[page,P]=useState(()=>legacyPilotLink?'Timetable':legacyRidershipLink?'Overview':['Compare routes',...workspaceTabs.map(([id])=>id),...evidenceTabs].find(id=>id===shared.get('view'))??'Overview'),[routes,R]=useState<Row[]>([]),[route,S]=useState(shared.get('route')||'M34+'),[peer,Q]=useState(shared.get('compare')||'M34A+'),[start,A]=useState(shared.get('from')||'2026-07-06'),[end,B]=useState(shared.get('to')||'2026-09-27'),[metric,M]=useState('rides_per_hour'),[days,D]=useState(20),[daytype,Y]=useState('All'),[session,V]=useState<Row|null>(null),[replay,E]=useState(false),[storedData,T]=useState<any>(null),[error,F]=useState(''),[busy,G]=useState(false),[trips,N]=useState(200),[stress,J]=useState(1),[source,U]=useState('observed'),[forecast,H]=useState<Row|null>(null),[date,K]=useState('2026-06-01');
const requestId=useRef(0);
const [playbackView,setPlaybackView]=useState<'hour'|'trends'>('hour');
const [reviewTab,setReviewTab]=useState(()=>legacyRidershipLink?'hourly':shared.get('review')||'daily');
const [planPanel, setPlanPanel] = useState<'schedule'|'express'|'pilot'>(()=>{
  const panel=shared.get('planning');
  return legacyPilotLink?'pilot':panel==='express'||panel==='pilot'?panel:'schedule';
});
const [planDate, setPlanDate] = useState('2026-09-15');
const [planHour,setPlanHour]=useState<number>();
const currentTimetableHour=useRef<number|undefined>(undefined);
const [reviewPlanDate,setReviewPlanDate]=useState('');
const scenarioOpened = useRef(page === 'Scenarios');
const planningPage = page === 'Timetable' || page === 'Scenarios';
const navPage = planningPage ? 'Timetable' : page;
const openPlan = (panel: 'schedule'|'express'|'pilot') => {setPlanPanel(panel); P('Timetable');};
const openDailyScenarios = () => {
  if(!scenarioOpened.current&&!replay&&source==='observed') K(planDate);
  scenarioOpened.current=true;
  P('Scenarios');
};
const planningViews = [
  {label:'Timetable', icon:CalendarDays, active:page==='Timetable'&&planPanel==='schedule', open:()=>openPlan('schedule')},
  {label:'Express design', icon:GitBranch, active:page==='Timetable'&&planPanel==='express', open:()=>openPlan('express')},
  {label:'Pilot review', icon:ListOrdered, active:page==='Timetable'&&planPanel==='pilot', open:()=>openPlan('pilot')},
  {label:'Daily scenarios', icon:SlidersHorizontal, active:page==='Scenarios', open:openDailyScenarios},
];
function planningButtons() {
  return planningViews.map(({label,icon:Icon,active,open})=><button key={label} type="button"
    aria-current={active?'page':undefined} aria-pressed={active} onClick={open}><Icon size={15} aria-hidden="true"/>{label}</button>);
}
const [inspectionHour, setInspectionHour] = useState<number>(() => Math.max(0, new Date().getHours() - 1));
const [resultView, setResultView] = useState<'chart'|'table'>('chart');
const [showFilters, setShowFilters] = useState(false);
useEffect(()=>{if(!replay&&metric==='forecast_rides_per_trip')M('rides_per_hour')},[replay,metric]);
type MapSize = 'compact' | 'expanded' | 'hidden';
const [mapLayouts, setMapLayouts] = useState<Record<string, MapSize>>({});
const mapSize = mapLayouts[page] ?? (page === 'Live service' ? 'compact' : 'hidden');
const setMapSize = (size: MapSize) => setMapLayouts(previous => ({...previous, [page]: size}));
const offersMap = ['Overview','Trends','Live service','Network audit'].includes(page);
const [livePeer,setLivePeer]=useState('');
const [busSelection,setBusSelection]=useState<{id:string;source:'map'|'card'}|null>(null);
const initialLivePeer=useRef(shared.get('liveCompare')||'');
useEffect(()=>{
  const url=new URL(window.location.href);
  Object.entries({view:page,route,compare:peer,from:start,to:end,liveCompare:livePeer}).forEach(([key,value])=>{
    if(value)url.searchParams.set(key,value);else url.searchParams.delete(key);
  });
  if(page==='Timetable'&&planPanel!=='schedule')url.searchParams.set('planning',planPanel);
  else url.searchParams.delete('planning');
  window.history.replaceState(null,'',url);
},[page,route,peer,start,end,livePeer,planPanel]);
useEffect(()=>setBusSelection(null),[page,route]);
const [peerVehicles,setPeerVehicles]=useState<Vehicle[]>([]);
const updateLiveComparison=useCallback((id:string,buses:Vehicle[])=>{setLivePeer(id);setPeerVehicles(buses)},[]);
const [liveVehicles, setLiveVehicles] = useState<Vehicle[]>([]);
useEffect(()=>{
  setBusSelection(selected => selected && liveVehicles.some(bus => bus.vehicle_id === selected.id) ? selected : null);
},[liveVehicles]);
const [savedOnly,setSavedOnly]=useState(false);
const [savedRoutes,setSavedRoutes]=useState<string[]>(()=>{
  try {
    const stored=JSON.parse(localStorage.getItem('routeranker.savedRoutes') || '[]');
    return Array.isArray(stored)?stored.filter((id:unknown)=>typeof id==='string'):[];
  } catch {return [];}
});
const [storageNotice,setStorageNotice]=useState('');
function toggleSavedRoute(){
  const next=savedRoutes.includes(route)?savedRoutes.filter(id=>id!==route):[...savedRoutes,route];
  setSavedRoutes(next);
  try {localStorage.setItem('routeranker.savedRoutes',JSON.stringify(next));setStorageNotice('');}
  catch {setStorageNotice('Saved for this session only. Browser storage is unavailable.');}
}

const workspace = workspaceTabs.some(([key]) => key === page);
const selectMapRoute = (selected: string) => {
  if (selected !== route && selected === peer) Q(route);
  S(selected);
  P('Overview');
};
const compare = page === 'Compare routes';
const recordsWorkspace = evidenceTabs.includes(page) || page === 'Route groups';
const fixedPeriod = ['Compare routes','Route detail','Review priorities'].includes(page);
const usesPeriod = ['Overview','Network audit','Compare routes','Route detail','Review priorities'].includes(page);
const handoffDate=start===end ? start
  : reviewPlanDate>=start&&reviewPlanDate<=end ? reviewPlanDate
  : planDate>=start&&planDate<=end ? planDate : end;
function planFromEvidence(useHour:boolean){
  setPlanDate(handoffDate);
  setPlanHour(useHour ? inspectionHour : undefined);
  openPlan('schedule');
}
const updateStart = (value:string) => {if(!value)return;A(value);if(value>end)B(value);};
const updateEnd = (value:string) => {if(!value)return;B(value);if(value<start)A(value);};
const visibleRoutes = routes.filter(item=>!savedOnly||savedRoutes.includes(item.route));
const pickerRoutes = visibleRoutes.some(item=>item.route===route)
  ? visibleRoutes : routes.filter(item=>item.route===route).concat(visibleRoutes);

const[monitorRefresh,refreshMonitor]=useState(0);
const viewKey=JSON.stringify([page,route,peer,start,end,metric,days,daytype,replay,session?.id,session?.virtual_date]);
const data=storedData?.key===viewKey?storedData.value:null;
const ctx=replay&&session?'&mode=replay&session_id='+session.id:'';
async function run(fn:()=>Promise<any>){const id=++requestId.current;G(true);F('');try{const x=await fn();if(id===requestId.current)T({key:viewKey,value:x});return x}catch(e){if(id===requestId.current)F(String(e))}finally{if(id===requestId.current)G(false)}}
const readCache=useRef(new globalThis.Map<string,{value:Row;expires:number}>());
async function read(path:string){
 if(replay || path.startsWith('scenarios')) return api(path);
 const cache=readCache.current;
 const cached=cache.get(path);
 if(cached && cached.expires>Date.now()) return cached.value;
 const value=await api(path);
 if(cache.size>=24) cache.delete(cache.keys().next().value!);
 cache.set(path,{value,expires:Date.now()+60_000});
 return value;
}
async function load(){const filters=new URLSearchParams({start_date:start,end_date:end,day_type:daytype});if(page==='Overview')await run(()=>read('data/coverage?x=1'+ctx));if(page==='Route detail')await run(()=>read('routes/'+encodeURIComponent(route)+'/history?'+filters+ctx));if(page==='Review priorities')await run(()=>read('rankings?'+filters+'&metric='+metric+'&minimum_days='+days+ctx));if(page==='Compare routes'&&route!==peer)await run(()=>read('routes/compare?'+filters+'&routes='+encodeURIComponent(route+','+peer)+ctx));if(page==='Route groups')await run(()=>read('route-groups?x=1'+ctx));if(page==='Forecasts')await run(()=>read(replay&&session?'forecasts?session_id='+session.id:'models'));if(page==='Scenarios')await run(()=>read('scenarios'+(replay&&session?'?session_id='+session.id:'')));}
const [routeLoading,setRouteLoading]=useState(true);
const [routeLoadError,setRouteLoadError]=useState(false);
const loadRoutes=useCallback(()=>{setRouteLoading(true);setRouteLoadError(false);api('routes').then(x=>R(x.items)).catch(()=>setRouteLoadError(true)).finally(()=>setRouteLoading(false));},[]);
useEffect(loadRoutes,[loadRoutes]);
useEffect(()=>{document.title=(planningPage?'Service planning':pageLabels[page])+' | RouteRanker';},[page,planningPage]);
const settingsMenu=useRef<HTMLDetailsElement>(null);
useEffect(()=>{
 const close=(event:PointerEvent)=>{if(settingsMenu.current&&!settingsMenu.current.contains(event.target as Node))settingsMenu.current.open=false;};
 const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&settingsMenu.current?.open){settingsMenu.current.open=false;settingsMenu.current.querySelector('summary')?.focus();}};
 document.addEventListener('pointerdown',close);document.addEventListener('keydown',escape);
 return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape);};
},[]);
useEffect(()=>{requestId.current++;T(null);G(false);F('');load();return()=>{requestId.current++}},[page,route,peer,start,end,metric,days,daytype,replay,session?.virtual_date,session?.id]);
useEffect(()=>{if(session?.state!=='running')return;const id=setInterval(()=>api('replays/'+session.id).then(V).catch(e=>F(String(e))),1000);return()=>clearInterval(id)},[session?.id,session?.state]);
useEffect(()=>{H(null)},[route,replay,session?.id]);
async function control(action:string){const x=await run(()=>api('replays/'+session?.id+'/control',{action,days:1,speed_seconds:5}));if(x)V(x)}
const activeGroup=navigation.find(group=>group.pages.includes(navPage))??navigation[0];
const lastWorkspace=useRef<Record<string,string>>({});
useEffect(()=>{lastWorkspace.current[activeGroup.label]=page},[activeGroup,page]);
const rows=Array.isArray(data?.items)?data.items:[];
return <div className={planningPage ? 'planner-app route-shell route-shell-planning' : 'planner-app route-shell'}>
<a className="skip-link" href="#workspace-content">Skip to workspace</a>
<div className="route-shell-nav">
  <div className="brand">Route<span>Ranker</span></div>
  <nav className="route-nav-list workspace-rail" aria-label="Main menu">
    {navigation.map(group=>{
      const Icon=group.icon;
      return <button key={group.label} type="button" aria-current={activeGroup===group?'page':undefined}
        onClick={()=>P(lastWorkspace.current[group.label]??group.pages[0])}>
        <Icon size={19} aria-hidden="true"/><span>{group.label}</span>
      </button>;
    })}
  </nav>
  <label className="route-nav-mobile">Workspace view<select aria-label="Workspace view" value={navPage} onChange={event=>P(event.target.value)}>
    {navigation.map(group=><optgroup label={group.label} key={group.label}>
      {group.pages.map(key=><option key={key} value={key}>{key==='Timetable'?'Service planning':pageLabels[key]}</option>)}
    </optgroup>)}
  </select></label>
</div>
<main id="workspace-content" tabIndex={-1} className={planningPage ? 'planner-main planning-design' : 'planner-main'}>
<header className="route-page-header">
  <h1>{planningPage?'Service planning':pageLabels[page]}</h1>
  <div className="route-page-tools">
  {(workspace||page==='Route detail')&&<div className="route-toolbar"><label htmlFor="workspace-route">Selected route</label>
 {routeLoading?<RouteListSkeleton/>:routeLoadError?<span role="alert">Routes unavailable. <a href="/api/routes" target="_blank" rel="noreferrer">Sign in to the API</a> and then <button type="button" onClick={loadRoutes}><RefreshCw size={14} aria-hidden="true"/>Retry</button></span>:
 <select id="workspace-route" value={route} onChange={event=>S(event.target.value)} disabled={!pickerRoutes.length}>
  {!pickerRoutes.length&&<option value="">No routes available</option>}
  {pickerRoutes.map(item=><option key={item.route} value={item.route}>{item.route} - {item.name}</option>)}
 </select>}
</div>}
  {usesPeriod&&!fixedPeriod&&<button className="filter-toggle" aria-label="Period filters" aria-controls="period-filter-panel" aria-expanded={showFilters} onClick={()=>setShowFilters(!showFilters)}>
    <ListFilter size={16} aria-hidden="true"/> {start} to {end} / {daytype==='All'?'All days':daytype}
  </button>}
  {offersMap&&<label className="route-map-mode"><span><Map size={15} aria-hidden="true"/> Map layout</span>
    <select aria-label="Map layout" value={mapSize} onChange={event=>setMapSize(event.target.value as MapSize)}>
      <option value="hidden">Data only</option><option value="compact">Compact map</option><option value="expanded">Wide map</option>
    </select></label>}
  <details key={page} ref={settingsMenu} className="route-tools"><summary>Settings</summary><div className="route-tools-panel">
    <label className="mode">Analysis mode<select aria-label="Analysis mode" value={replay?'replay':'historical'} onChange={e=>{const active=e.target.value==='replay';E(active);if(active&&session){A('2026-04-01');B(session.available_through)}else{A('2026-07-06');B('2026-09-27')}}}><option value="historical">Historical observations</option><option value="replay" disabled={!session||busy}>Historical replay</option></select></label>
    {(workspace||page==='Route detail')&&<div className="actions"> <button type="button" disabled={!routes.some(item=>item.route===route)} onClick={toggleSavedRoute}>{savedRoutes.includes(route)?<BookmarkCheck size={16} aria-hidden="true"/>:<Bookmark size={16} aria-hidden="true"/>}{savedRoutes.includes(route)?'Remove saved route':'Save route'}</button>
 <button type="button" aria-pressed={savedOnly} disabled={!savedOnly&&!savedRoutes.length} onClick={()=>setSavedOnly(!savedOnly)}>{savedOnly?'Show all routes':'Show saved routes'}</button>
 {storageNotice&&<span role="status">{storageNotice}</span>}
</div>}
  </div></details>
  </div>
  <nav className="workspace-submenu hour-result-switch" aria-label={activeGroup.label+' views'}>
    {activeGroup.pages.map(key=><button key={key} type="button" aria-current={navPage===key?'page':undefined}
      onClick={()=>P(key)}>{key==='Timetable'?'Service planning':pageLabels[key]}</button>)}
  </nav>
</header>
{replay&&session&&<div className="banner">Replay date <b>{session.virtual_date}</b> / Observations through {session.available_through}</div>}
<div id="period-filter-panel" className="filters" hidden={!usesPeriod||(!fixedPeriod&&!showFilters)}>{!workspace&&page!=='Route detail'&&<label>Route<select aria-label="Route" value={route} onChange={e=>S(e.target.value)}>{routes.map(r=><option key={r.route}>{r.route}</option>)}</select></label>}{page==='Compare routes'&&<label>Compare with<select aria-label="Compare with" value={peer} onChange={e=>Q(e.target.value)}>{routes.map(r=><option key={r.route}>{r.route}</option>)}</select></label>}<label>Period start<input type="date" value={start} onChange={e=>updateStart(e.target.value)}/></label><label>Period end<input type="date" value={end} onChange={e=>updateEnd(e.target.value)}/></label><label>Period day type<select aria-label="Period day type" value={daytype} onChange={e=>Y(e.target.value)}>{['All','Weekday','Saturday','Sunday'].map(v=><option key={v}>{v}</option>)}</select></label><button onClick={()=>{A('2026-07-06');B(replay&&session?session.available_through:'2026-09-27');Y('All')}}>Reset period</button>{!fixedPeriod&&<button onClick={()=>setShowFilters(false)}>Done</button>}</div>{error&&<div role="alert" className="error">{error} <button type="button" disabled={busy} onClick={()=>{readCache.current.clear();load();}}><RefreshCw size={14} aria-hidden="true"/> Retry data</button></div>}{busy&&<WorkspaceSkeleton label="Loading verified records"/>}

<div className={workspace&&!planningPage?'planner-grid route-workspace-grid map-'+mapSize+(['Forecasts','Scenarios'].includes(page)?' planning-focus':''):'planner-single'}>
{offersMap&&mapSize!=='hidden'&&<>
  <div className="planner-center">
    <Suspense fallback={<MapSkeleton workspace/>}>
      <NetworkMap selectedBus={busSelection?.id} onBusSelect={id=>setBusSelection({id,source:'map'})} route={route} peer={page==='Live service'?livePeer:undefined} peerVehicles={page==='Live service'?peerVehicles:undefined} context={ctx} onSelect={selectMapRoute} vehicles={page==='Live service'&&!replay ? liveVehicles : undefined} showDestinationIndex={page!=='Live service'||!!livePeer} workspace/>
    </Suspense>
  </div>
</>}
<div className={workspace&&!planningPage?'planner-inspector':'planner-content'}>
{planningPage&&<div className="planning-workflow">
  <nav className="planning-workflow-tabs" aria-label="Service planning views">
    {planningButtons()}
  </nav>
  <div className="planning-context"><strong aria-label="Selected planning route">{route}</strong>
    {page==='Timetable'&&<label className="planning-service-date">Service date<input type="date" value={planDate} onChange={event=>{if(event.target.value)setPlanDate(event.target.value)}}/></label>}
  </div>
  {page==='Timetable'&&<button type="button" onClick={()=>{
    A(planDate);B(planDate);Y('All');if(currentTimetableHour.current!==undefined)setInspectionHour(Math.min(currentTimetableHour.current,23));setReviewTab('hourly');setShowFilters(true);P('Overview');
  }}>View hourly evidence</button>}
  {page==='Scenarios'&&!replay&&source==='observed'&&date!==planDate&&<button type="button" onClick={()=>K(planDate)}>Use timetable date</button>}
</div>}

{page==='Route detail'&&<RouteBrief route={route} start={start} end={end} daytype={daytype} context={ctx} onOpen={view=>{if(view==='Trends'){setReviewTab('hourly');P('Overview');}else if(view==='Timetable')planFromEvidence(false);else P(view)}}/>}
{page==='Overview'&&<>
 <nav className="hour-result-switch" aria-label="Route review views">
  {([['daily','Daily'],['hourly','Hourly'],['balance','Demand vs. service'],['playback','Playback']] as const).map(([key,label])=>
   <button key={key} type="button" disabled={replay&&key==='playback'} aria-pressed={reviewTab===key}
    onClick={()=>setReviewTab(key)}>{label}</button>)}
 </nav>

 {!replay&&<div hidden={reviewTab!=='playback'}>
  {reviewTab==='playback'&&<Suspense fallback={<WorkspaceSkeleton label="Loading playback"/>}>
   <div className="hour-result-switch" role="group" aria-label="Playback view">
    <button type="button" aria-pressed={playbackView==='hour'} onClick={()=>setPlaybackView('hour')}>Hour review</button>
    <button type="button" aria-pressed={playbackView==='trends'} onClick={()=>setPlaybackView('trends')}>Ridership trends</button>
   </div>
   <MonitorBoard route={route} refreshKey={monitorRefresh} selectedHour={inspectionHour} onHour={setInspectionHour}
    onSelectRoute={S} active view={playbackView} resultView={resultView} onResultView={setResultView}/>
  </Suspense>}
 </div>}
 {reviewTab==='daily'&&<RouteBrief route={route} start={start} end={end} daytype={daytype} context={ctx} onOpen={view=>{if(view==='Trends'){setReviewTab('hourly');P('Overview');}else if(view==='Timetable')planFromEvidence(false);else P(view)}}/>}
 {reviewTab==='hourly'&&<section className="filters" aria-label="Plan from hourly evidence">
   <label>Timetable service date<input type="date" min={start} max={end} value={handoffDate}
    readOnly={start===end} onChange={event=>setReviewPlanDate(event.target.value)}/></label>
   <button type="button" onClick={()=>planFromEvidence(true)}>Test frequency at {String(inspectionHour).padStart(2,'0')}:00</button>
   {start!==end&&<p className="caption">Hourly figures summarize the selected period. Pick one service date to open its archived timetable.</p>}
 </section>}
 {(reviewTab==='hourly'||reviewTab==='balance')&&<Suspense fallback={<WorkspaceSkeleton label="Loading hourly evidence"/>}>
  <HourlyDemand onUseAvailablePeriod={()=>{E(false);A('2026-07-01');B('2026-09-30');Y('All');setShowFilters(true)}}
   selectedHour={inspectionHour} onHour={setInspectionHour} compact route={route} start={start} end={end}
   daytype={daytype} context={ctx} minimumDates={start===end?1:5} indicator={reviewTab==='balance'?'balance':'boardings'}/>
 </Suspense>}
 <details><summary>Capabilities and evidence boundaries</summary><Suspense fallback={<WorkspaceSkeleton label="Loading capabilities"/>}><CapabilityPanel context={ctx}/></Suspense></details>
</>}
{page==='Live service'&&(replay ? <section><h2>Live service</h2><p>Switch Analysis mode to Historical observations to open the current service feeds.</p></section> : <Suspense fallback={<WorkspaceSkeleton label="Loading live service"/>}><LiveService initialPeer={initialLivePeer.current} mapBus={busSelection?.source==='map'?busSelection.id:undefined} onLocateBus={id=>{if(mapSize==='hidden')setMapSize('compact');setBusSelection({id,source:'card'})}} onComparison={updateLiveComparison} key={route} route={route} routes={routes.map(item=>item.route)} onVehicles={setLiveVehicles}/></Suspense>)}
{page==='Network audit'&&<Suspense fallback={<WorkspaceSkeleton label="Loading audit workspace"/>}><NetworkAudit route={route} start={start} end={end} daytype={daytype} context={ctx}/></Suspense>}


{page==='Review priorities'&&<section className="filters"><label>Ranking indicator<select aria-label="Ranking indicator" value={metric} onChange={e=>M(e.target.value)}>{['mean_daily_rides','rides_per_trip','rides_per_hour',...(replay?['forecast_rides_per_trip']:[])].map(v=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select></label><label>Minimum observed days<input type="number" min="1" value={days} onChange={e=>D(+e.target.value)}/></label><p>Service ratios use matched dates. Eligibility and sample sizes accompany every result.</p>
 {!replay&&<button type="button" onClick={()=>P('Forecasts')}>Open modeled route ranking in Forecast</button>}</section>}
{page==='Replay'&&<section><h2>Daily historical replay</h2><p>Advance historical time to reveal observations under the reporting policy. Forecasts retain their original issue context.</p><label>Starting date<input type="date" value={date} min="2026-06-01" max="2026-07-31" onChange={e=>K(e.target.value)}/></label><div className="actions"><button onClick={async()=>{const x=await run(()=>api('replays',{start_date:date,end_date:'2026-07-31',speed_seconds:5}));if(x){V(x);E(true);A('2026-04-01');B(x.available_through)}}}>Create replay</button>{['start','pause','advance','reset'].map(a=><button disabled={!session||busy} onClick={()=>control(a)} key={a}>{a}</button>)}</div>{session&&<details><summary>Replay session details</summary><dl>{Object.entries(session).map(([k,v])=><React.Fragment key={k}><dt>{k.replaceAll('_',' ')}</dt><dd>{String(v??'Unavailable')}</dd></React.Fragment>)}</dl></details>}</section>}
{page==='Timetable'&&planPanel==='pilot'&&<Suspense fallback={<WorkspaceSkeleton label="Loading pilot workspace"/>}><PilotWorkspace route={route} serviceDate={planDate}/></Suspense>}
{page==='Forecasts'&&!replay&&<AnalysisSwitch label="Forecast workspace" panels={[
 {label:'Forecast',content:!replay&&<Suspense fallback={<WorkspaceSkeleton label="Loading forecast workspace"/>}><ForecastLab route={route} onScenario={prediction=>{H(prediction);U('forecast');K(prediction.target_date);N(prediction.proposed_trips??prediction.scheduled_trips);J(1);P('Scenarios')}}/></Suspense>},
 {label:'Route ranking and map',content:<Suspense fallback={<WorkspaceSkeleton label="Loading ranking"/>}><ModeledRanking routes={routes.map(item=>item.route)}/></Suspense>},
 {label:'Hourly benchmark',content:<Suspense fallback={<WorkspaceSkeleton label="Loading hourly benchmark"/>}><HourlyBenchmark route={route}/></Suspense>},
 {label:'Next 7 days',content:<section><h2>Upcoming boarding forecasts</h2><button type="button" onClick={()=>P('Live service')}>Open Live service</button><p>Select Boarding forecast to check the next seven service dates.</p></section>},
 {label:'Model experiments',content:<Suspense fallback={<WorkspaceSkeleton label="Loading experiments"/>}><ModelExperiments/></Suspense>},
 {label:'Validation and scores',content:<><ModelEvaluation models={rows}/><Suspense fallback={<WorkspaceSkeleton label="Loading diagnostics"/>}><EvaluationEvidence route={route} context={ctx} onPlan={()=>openPlan("schedule")}/></Suspense></>},
]}/>}
{page==='Forecasts'&&replay&&<section><h2>Issue a dated forecast</h2><p>Create a replay first. Predictions use the session's frozen model and released history.</p><button disabled={!session||busy} onClick={async()=>{const x=await run(()=>api('forecasts',{route,target_date:session?.virtual_date,session_id:session?.id}));if(x)H(x)}}>Forecast selected route</button>{forecast&&<><ForecastCard forecast={forecast}/><button onClick={()=>{U('forecast');K(forecast.target_date);P('Scenarios')}}>Test a service change</button></>}</section>}
{planningPage&&<div hidden={page!=='Timetable'||planPanel!=='schedule'}>
  <Suspense fallback={<WorkspaceSkeleton label="Loading timetable workspace"/>}><Timetable key={route} route={route} serviceDate={planDate} initialHour={planHour} onHour={hour=>{currentTimetableHour.current=hour;}}/></Suspense>
</div>}
{page==='Timetable'&&planPanel==='express'&&<Suspense fallback={<WorkspaceSkeleton label="Loading express design"/>}>
  <RouteDesign key={route+planDate} route={route} serviceDate={planDate}/>
</Suspense>}
{page==='Scenarios'&&<section><h2>Service scenario</h2>{source==='forecast'&&forecast&&<p className="notice">Forecast for {forecast.route} / {forecast.target_date} / {Math.round(forecast.prediction).toLocaleString()} predicted boardings / {forecast.scheduled_trips} baseline departures</p>}<div className="filters"><label>Baseline date<input type="date" value={date} onChange={e=>K(e.target.value)}/></label><label>Proposed scheduled trips<input type="number" min="0" value={trips} onChange={e=>N(+e.target.value)}/></label><label>Demand source<select aria-label="Demand source" value={source} onChange={e=>U(e.target.value)}><option value="observed">Observed</option><option value="forecast">Saved forecast</option></select></label><label>Demand stress multiplier<input type="number" min="0" step="0.1" value={stress} onChange={e=>J(+e.target.value)}/></label></div>{source==='forecast'&&(!forecast||forecast.route!==route||forecast.target_date!==date)&&<p className="notice" role="status">Generate a forecast for this route and baseline date before saving a forecast-based scenario. <button onClick={()=>P('Forecasts')}>Open forecast workspace</button></p>}<p>Hours scale with baseline clock-date service-hour exposure per departure. A demand multiplier is a planner assumption. Zero service yields undefined demand/service ratios.</p><button disabled={busy||!date||!Number.isFinite(trips)||trips<0||!Number.isFinite(stress)||stress<0||(source==='forecast'&&(!forecast||forecast.route!==route||forecast.target_date!==date))} onClick={()=>run(()=>api('scenarios',{route,date:replay?session?.virtual_date:date,proposed_trips:trips,demand_source:source,forecast_id:source==='forecast'?forecast?.id:null,session_id:replay?session?.id:null,demand_multiplier:stress,title:'Service frequency review'}))}>Calculate and save scenario</button></section>}
{compare&&<Suspense fallback={<WorkspaceSkeleton label="Loading comparison"/>}><CompareResults route={route} peer={peer} start={start} end={end} result={data}/></Suspense>}
{compare&&<Suspense fallback={<MapSkeleton/>}><NetworkMap route={route} peer={page==='Compare routes'?peer:undefined} context={ctx} onSelect={r=>{S(r);P('Route detail')}}/></Suspense>}
{page==='Overview'&&replay&&data&&<Metrics items={[{label:'Study routes',value:data.routes,hint:'Manhattan cohort'},{label:'Dataset version',value:data.data_version},{label:'Missing demand records',value:data.quality?.missing_demand_rows,hint:'Kept missing, not filled with zero'}]}/>}
{page==='Route detail'&&rows.length>0&&<section><h2>Daily recorded boardings</h2><ResponsiveContainer width="100%" height={300}><LineChart data={rows}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date"/><YAxis/><Tooltip/><Line dataKey="rides" stroke="#087f8c" dot={false} connectNulls={false}/></LineChart></ResponsiveContainer></section>}
{recordsWorkspace&&page!=='Replay'&&<AnalysisSwitch key={page} label={pageLabels[page]+' views'} panels={[
 ...(page==='Route groups'?[{label:'Cluster visualization',content:busy?<WorkspaceSkeleton label="Loading route groups"/>:error?<p>Route groups could not be loaded.</p>:<RouteGroupChart rows={rows} onRoute={r=>{S(r);P('Route detail')}}/>}]:[]),
 {label:page==='Route groups'?'Cluster assignments':'Records',content:<>{busy?<WorkspaceSkeleton label="Loading evidence records"/>:error?<p>Evidence could not be loaded for this selection.</p>:<Table rows={rows} onRoute={r=>{S(r);P('Route detail')}}/>}</>},
 ...(page==='Route detail'?[{label:'Route map',content:<Suspense fallback={<MapSkeleton/>}><NetworkMap route={route} context={ctx} onSelect={S}/></Suspense>}]:[]),
 {label:page==='Route groups'?'Data and methodology':'Coverage and sources',content:<>
  <h2>Coverage and sources</h2>
  {data?.context?<dl className="evidence-context">{Object.entries(data.context).filter(([,value])=>value!=null).map(([key,value])=>
   <div key={key}><dt>{key.replaceAll('_',' ')}</dt><dd>{typeof value==='object'?JSON.stringify(value):String(value)}</dd></div>)}</dl>:<p>Source context appears when the records are available.</p>}
 </>},
]}/>}
{(recordsWorkspace||page==='Forecasts'&&!replay)?null:page==='Scenarios'&&data?.baseline?<ScenarioCard scenario={data}/>:page==='Scenarios'&&rows.length?rows.map((r:Row)=><ScenarioCard scenario={r} key={r.id}/>):page==='Forecasts'&&replay?rows.filter((r:Row)=>r.route===route).slice(0,14).map((r:Row)=><ForecastCard forecast={r} key={r.id}/>):compare?null:rows.length>0?<details><summary>Detailed records ({rows.length})</summary><section><Table rows={rows} onRoute={r=>{S(r);P('Route detail')}}/></section></details>:data&&page==='Scenarios'&&<details><summary>Detailed data evidence</summary><pre>{JSON.stringify(data,null,2)}</pre></details>}{!recordsWorkspace&&!compare&&page!=='Overview'&&data?.context&&<details><summary>Coverage and provenance</summary><pre>{JSON.stringify(data.context,null,2)}</pre></details>}</div></div></main></div>}
createRoot(document.getElementById('root')!).render(<WorkspaceBoundary><App/></WorkspaceBoundary>);
