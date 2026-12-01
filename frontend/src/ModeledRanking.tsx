import {ListOrdered} from 'lucide-react';
import {MapSkeleton} from './RouteSkeleton';
import {lazy,Suspense,useEffect,useState} from 'react';

const NetworkMap = lazy(() => import('./NetworkMap'));
type Forecast = {route:string; prediction:number|null; scheduled_trips:number|null; status:string};
type Ranked = Forecast & {pressure:number|null};

export default function ModeledRanking({routes}:{routes:string[]}) {
 const [date,setDate]=useState('2026-07-21');
 const [result,setResult]=useState<Ranked[]>([]);
 const [progress,setProgress]=useState(0);
 const [running,setRunning]=useState(false);
 const [first,setFirst]=useState('');
 const [second,setSecond]=useState('');
 const [controller,setController]=useState<AbortController|null>(null);
 useEffect(()=>()=>controller?.abort(),[controller]);
 async function rank(){
  const active=new AbortController();
  setController(active);setResult([]);setProgress(0);setRunning(true);setFirst('');setSecond('');
  const rows:Ranked[]=[];
  for(const route of routes){
   if(active.signal.aborted)break;
   try {
    const response=await fetch('/api/forecasts',{
     method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.any([active.signal,AbortSignal.timeout(20000)]),
     body:JSON.stringify({route,target_date:date}),
    });
    if(!response.ok)throw new Error();
    const forecast:Forecast=await response.json();
    rows.push({...forecast,route,pressure:forecast.prediction!=null&&forecast.scheduled_trips!=null&&forecast.scheduled_trips>0?forecast.prediction/forecast.scheduled_trips:null});
   }catch{
    if(active.signal.aborted)break;
    rows.push({route,prediction:null,scheduled_trips:null,status:'Request failed',pressure:null});
   }
   setProgress(rows.length);
  }
  if(active.signal.aborted)return;
  rows.sort((a,b)=>(b.pressure??-1)-(a.pressure??-1)||a.route.localeCompare(b.route));
  setResult(rows);setRunning(false);
  const eligible=rows.filter(row=>row.pressure!==null);
  setFirst(eligible[0]?.route??'');setSecond(eligible[1]?.route??'');
 }
 const eligible=result.filter(row=>row.pressure!==null);
 const format=(value:number|null)=>value==null?'Unavailable':value.toLocaleString(undefined,{maximumFractionDigits:2});
 return <section>
  <h2>Modeled demand ranking</h2>
  <p>Compare predicted daily boardings per scheduled departure on one historical date. This measure flags routes for demand and frequency review. Onboard occupancy requires vehicle-level load and capacity.</p>
  <div className="filters"><label>Ranking date<input type="date" min="2026-06-01" max="2026-07-31" value={date} disabled={running} onChange={event=>{setDate(event.target.value);setResult([]);setFirst('');setSecond('')}}/></label>
  <button type="button" disabled={running||!routes.length||date<'2026-06-01'||date>'2026-07-31'} onClick={()=>void rank()}><ListOrdered size={16} aria-hidden="true"/>Rank study routes</button>
  {running&&<button type="button" onClick={()=>{controller?.abort();setRunning(false)}}>Cancel ranking</button>}</div>
  {running&&<p role="status">{progress} of {routes.length} routes checked</p>}
  {result.length>0&&<>
   <p role="status">{eligible.length} of {result.length} routes ranked for {date}. Routes need a prediction and positive scheduled departures.</p>
   {first&&<><div className="filters">
    <label>Map route<select value={first} onChange={e=>setFirst(e.target.value)}>{eligible.map(row=><option key={row.route} value={row.route}>{row.route} · {format(row.pressure)} predicted boardings/departure</option>)}</select></label>
    <label>Compare rank on map<select value={second===first?'':second} onChange={e=>setSecond(e.target.value)}><option value="">Select a second route</option>{eligible.filter(row=>row.route!==first).map(row=><option key={row.route} value={row.route}>{row.route} · {format(row.pressure)}</option>)}</select></label>
   </div><Suspense fallback={<p>Loading map…</p>}><NetworkMap route={first} peer={second===first?undefined:second||undefined} routeLabels={Object.fromEntries(eligible.map((row,index)=>[row.route,'Rank '+(index+1)+' ? '+format(row.pressure)+' predicted boardings per departure']))} context=""  onSelect={setFirst}/></Suspense></>}
   <div className="scroll"><table aria-label="Modeled route ranking"><thead><tr><th>Rank</th><th>Route</th><th>Predicted boardings</th><th>Scheduled departures</th><th>Predicted boardings per departure</th><th>Forecast status</th></tr></thead>
   <tbody>{result.map((row,index)=><tr key={row.route}><td>{row.pressure===null?'—':index+1}</td><th scope="row">{row.pressure===null?row.route:<button type="button" onClick={()=>setFirst(row.route)}>{row.route}</button>}</th><td>{format(row.prediction)}</td><td>{format(row.scheduled_trips)}</td><td>{format(row.pressure)}</td><td>{row.status.replaceAll('_',' ')}</td></tr>)}</tbody></table></div>
  </>}
 </section>;
}
