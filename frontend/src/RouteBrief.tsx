import {useEffect,useState} from 'react';
import {Radio,MapPinned,Sparkles,ChartNoAxesCombined,CalendarDays} from 'lucide-react';
import {WorkspaceSkeleton} from './RouteSkeleton';
import {number,type Row} from './PlanningCards';
export default function RouteBrief({route,start,end,daytype,context,onOpen}:{route:string;start:string;end:string;daytype:string;context:string;onOpen:(page:string)=>void}) {
 const [report,setReport]=useState<Row|null>(null);
 const [error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();setReport(null);setError('');
  const query=new URLSearchParams({start_date:start,end_date:end,day_type:daytype});
  fetch('/api/routes/'+encodeURIComponent(route)+'/audit?'+query+context,{signal:controller.signal}).then(async response=>{
   if(!response.ok)throw Error('Route summary unavailable');return response.json();
  }).then(setReport).catch(error=>{if(!controller.signal.aborted)setError(String(error))});
  return()=>controller.abort();
 },[route,start,end,daytype,context]);
 const findings:Row[]=report?.checklist?.filter((check:Row)=>check.status==='review_required')??[];
 return <section className="route-brief" aria-label="Route planning summary">
  <div className="section-heading"><h2>{route} at a glance</h2><span className="badge">Historical period</span></div>
  <p className="caption">{start} to {end} / {daytype}</p>
  {error&&<p role="status">{error}</p>}
  {!report&&!error&&<WorkspaceSkeleton label="Checking route evidence"/>}
  {report&&<>
   <div className="brief-metrics"><div><span>Mean daily boardings</span><strong>{number(report.demand.mean_daily_boardings,0)}</strong><small>{report.demand.observed_days} observed dates</small></div><div><span>Checks needing review</span><strong>{findings.length}</strong><small>{report.demand.hourly.complete_paired_dates} complete paired dates</small></div></div>
   {findings.length>0?<button className="brief-finding" onClick={()=>onOpen('Network audit')}><MapPinned size={18} aria-hidden="true"/><span><strong>{findings[0].title}</strong><small>{findings[0].reason}</small></span></button>:<p>No checks exceed the current review thresholds.</p>}
  </>}
  <div className="brief-actions"><button onClick={()=>onOpen('Live service')}><Radio size={17} aria-hidden="true"/><span>Find current buses</span></button><button onClick={()=>onOpen('Trends')}><ChartNoAxesCombined size={17} aria-hidden="true"/><span>Explore ridership</span></button><button onClick={()=>onOpen('Forecasts')}><Sparkles size={17} aria-hidden="true"/><span>Forecast demand</span></button><button onClick={()=>onOpen('Network audit')}><MapPinned size={17} aria-hidden="true"/><span>Inspect route audit</span></button><button onClick={()=>onOpen('Timetable')}><CalendarDays size={17} aria-hidden="true"/><span>Plan a timetable change</span></button></div>
 </section>;
}
