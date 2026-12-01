import {useEffect,useState} from 'react';
import {Activity,CalendarCheck,ClipboardCheck,Download} from 'lucide-react';
import {Bar,BarChart,CartesianGrid,Legend,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import AnalysisSwitch from './AnalysisSwitch';
import {downloadCsv} from './downloadCsv';
import {Metrics,number,type Row} from './PlanningCards';


async function pilotApi(path:string, body?:Row,signal?:AbortSignal){
 const response=await fetch('/api/pilot/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal}:{signal});
 const data=await response.json();
 if(!response.ok)throw new Error(typeof data.detail==='string'?data.detail:'The selected request could not be accepted.');
 return data;
}

function useRead(path:string, revision=0): {data?:Row;error?:string;loading:boolean}{
 const [state,setState]=useState<{path:string;revision:number;data?:Row;error?:string}>({path:'',revision:-1});
 useEffect(()=>{
  const controller=new AbortController();
  pilotApi(path,undefined,controller.signal)
   .then(data=>{if(!controller.signal.aborted)setState({path,revision,data})})
   .catch(error=>{if(!controller.signal.aborted)setState(previous=>({
    path,revision,data:previous.path===path?previous.data:undefined,error:error.message
   }))});
  return ()=>controller.abort();
 },[path,revision]);
 if(state.path!==path)return {loading:true};
 return {data:state.data,error:state.revision===revision?state.error:undefined,loading:state.revision!==revision};
}

function FeedStatus(){
 const {data,error}=useRead('status');
 return <div>
  <h2><Activity size={20} aria-hidden="true"/> Feed and account status</h2>
  <p>Coverage is counted over the past 24 hours of collection. One vehicle can appear in multiple reports. Trip and stop references are publisher identifiers for later matching.</p>
  {error&&<p role="alert">{error}</p>}
  {!data&&!error&&<p role="status">Checking collection coverage...</p>}
  {data&&<>
   <p>Access role <strong>{data.role}</strong>. Dataset {data.data_version}.</p>
   <div className="scroll"><table><thead><tr>{['Route','Collections','Latest usable collection (NY time)','Clock flags','Vehicle reports','Trip + stop references','Load + capacity'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
   <tbody>{data.routes.map((row:Row)=><tr key={row.route}><th scope="row">{row.route}</th><td>{row.samples}</td>
    <td>{row.last_usable?new Date(row.last_usable).toLocaleString(undefined,{timeZone:'America/New_York'}):'Unavailable'}</td>
    <td>{row.clock_flags}</td><td>{row.vehicle_reports}</td><td>{row.trip_stop_refs}</td><td>{row.capacity_reports}</td>
   </tr>)}</tbody></table></div>
  </>}
 </div>;
}

const nyDate = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const tomorrowDate=(offset=1)=>{
 const parts=Object.fromEntries(nyDate.formatToParts(new Date()).map(({type,value})=>[type,value]));
 const day=new Date(Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day)+offset));
 return day.toISOString().slice(0,10);
};

function HourlyCoverage({days, checkedAt, refresh, refreshing}: {days:Row[]; checkedAt:string; refresh:()=>void; refreshing:boolean}){
 const [selected,setSelected]=useState('');
 const [shown,setShown]=useState(24);
 const [playing,setPlaying]=useState(false);
 const day=days.find(item=>item.date===selected)??days.find(item=>item.boardings!=null)??days[0];
 useEffect(()=>{
  if(!playing)return;
  if(shown===24)return;
  const timer=window.setTimeout(()=>setShown(value=>value+1),160);
  return ()=>window.clearTimeout(timer);
 },[playing,shown]);
 if(!day)return null;
 const hours:(number|null)[]=day.hours??Array(24).fill(null);
 const revealed=hours.slice(0,shown);
 const received=revealed.filter(value=>value!=null).length;
 const published=hours.filter(value=>value!=null).length;
 const chart=hours.map((value,hour)=>({hour:String(hour).padStart(2,'0')+':00',boardings:hour<shown?value:null}));
 const maxBoardings=Math.max(1,...hours.map(value=>value??0));
 const replaying=playing&&shown<24;
 const status=day.boardings!=null?'Complete day':published===0?'Awaiting publication':published<24?'Partial publication':'Daily total unavailable';
 return <section aria-label="Hourly boarding coverage">
  <h3>Hourly boarding coverage</h3>
  <div className="filters">
   <label>Observation date<select value={day.date} onChange={event=>{setSelected(event.target.value);setPlaying(false);setShown(24);}}>
    {days.map(item=><option key={item.date}>{item.date}</option>)}
   </select></label>
   <button type="button" disabled={!published} onClick={()=>{
    if(replaying){setPlaying(false);}
    else if(shown<24){setPlaying(true);}
    else{setShown(0);setPlaying(true);}
   }}>{replaying?'Pause replay':shown<24?'Resume replay':'Replay hours'}</button>
   {shown<24&&<button type="button" onClick={()=>{setPlaying(false);setShown(24);}}>Show all hours</button>}
   <button type="button" disabled={refreshing} onClick={refresh}>{refreshing?'Checking MTA...':'Check for new data'}</button>
  </div>
  <p><strong>{status}</strong> ? {published} of 24 published hours{day.boardings!=null?` ? ${number(day.boardings)} daily boardings`:''}</p>
  {published>0&&<>
   <div aria-hidden="true">
    <ResponsiveContainer width="100%" height={210}>
     <BarChart data={chart} margin={{left:4,right:12,top:8,bottom:4}}>
      <CartesianGrid strokeDasharray="3 3" vertical={false}/>
      <XAxis dataKey="hour" interval={3}/>
      <YAxis domain={[0,maxBoardings]} width={44}/>
      <Tooltip filterNull/>
      <Bar dataKey="boardings" name="Published boardings" fill="#1e40af" radius={[3,3,0,0]} isAnimationActive={false}/>
     </BarChart>
    </ResponsiveContainer>
   </div>
   <p><progress aria-label="Hourly replay progress" max={24} value={shown}/> {shown} / 24 hours reviewed. {received} published records revealed.</p>
  </>}
  <details><summary>Hourly records</summary><div className="scroll">
   <table aria-label="Published boarding count by hour"><thead><tr><th scope="col">Hour (New York)</th><th scope="col">Boardings</th></tr></thead>
   <tbody>{chart.map((item,hour)=><tr key={item.hour}><th scope="row">{item.hour}</th>
    <td>{hour>=shown?'Awaiting replay':item.boardings==null?'Missing':number(item.boardings)}</td></tr>)}</tbody>
   </table>
  </div></details>
  <p className="caption">Publisher checked {new Date(checkedAt).toLocaleString(undefined,{timeZone:'America/New_York'})} New York time.</p>
 </section>;
}

export function ProspectiveForecasts({route}:{route:string}){
 const [date,setDate]=useState(()=>tomorrowDate());
 const [revision,refresh]=useState(0);
 const [message,notify]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [allRoutes,setAllRoutes]=useState(false);
 const {data,error:readError}=useRead('forecasts?route='+encodeURIComponent(route)+'&all_routes='+allRoutes,revision);
 async function submit(target_date:string,score=false,selectedRoute=route){
  setBusy(true);setError('');notify('');
  try{
   await pilotApi(score?'forecasts/score':'forecasts',{route:selectedRoute,target_date});
   notify(score?'Outcome score saved.':'Forecast and baseline registered before the target date.');
   refresh(value=>value+1);
  }catch(e){setError((e as Error).message)}
  finally{setBusy(false)}
 }
 async function registerWeek(){
  const dates=Array.from({length:7},(_,index)=>tomorrowDate(index+1));
  const existing=new Set((data?.items??[]).filter((row:Row)=>row.route===route).map((row:Row)=>row.target_date));
  const unavailable:string[]=[];
  let saved=0;
  setBusy(true);setError('');notify('');
  try{
   for(const target_date of dates){
    if(existing.has(target_date))continue;
    notify('Checking released inputs for '+target_date+'...');
    try{
     await pilotApi('forecasts',{route,target_date});
     saved++;
    }catch(e){
     unavailable.push(target_date+': '+(e as Error).message);
    }
   }
   notify(`${saved} registered; ${dates.filter(day=>existing.has(day)).length} already registered; ${unavailable.length} unavailable.`);
   setError(unavailable.join('\n'));
  }finally{
   refresh(value=>value+1);
   setBusy(false);
  }
 }
 const [historyRevision, refreshHistory]=useState(0);
 const {data:recent,error:recentError,loading:refreshingHistory}=useRead('recent-boardings?route='+encodeURIComponent(route),historyRevision);
 const nextDate=recent?.tomorrow??tomorrowDate();
 const nextForecast=(data?.items??[]).find((row:Row)=>row.route===route&&row.target_date===nextDate);
 const [registeredDate,setRegisteredDate]=useState('');
 const registeredForRoute:Row[]=(data?.items??[]).filter((row:Row)=>row.route===route);
 const selectedForecast=registeredForRoute.find(row=>row.target_date===registeredDate)??nextForecast??registeredForRoute[0];
 useEffect(()=>{
  const timer=window.setInterval(()=>refreshHistory(value=>value+1),3_600_000);
  return ()=>window.clearInterval(timer);
 },[]);
 const forecastInputs=selectedForecast?.payload.input_dates??[];
 const scored:Row[]=(data?.items??[]).filter((row:Row)=>row.actual!=null);
 const average=(key:string)=>scored.length?scored.reduce((total,row)=>total+row[key],0)/scored.length:null;
 return <div>
  <h2>Boarding forecast for {route}</h2>
  <Metrics items={[{label:`Predicted boardings for ${nextDate}`,value:nextForecast?.payload.prediction},
    {label:'Seasonal baseline',value:nextForecast?.payload.baseline}]}/>
  {data&&!nextForecast&&<button type="button" disabled={busy} onClick={()=>void submit(nextDate)}>Generate tomorrow's forecast</button>}
  <p>The table covers the last seven completed New York dates. Published totals can appear before they qualify for forecast training or scoring.</p>
  {recentError&&<p role="alert">{recentError} <button type="button" onClick={()=>refreshHistory(value=>value+1)}>Retry recent boardings</button></p>}
  {!recent&&!recentError&&<p role="status">Checking MTA for recent boarding totals...</p>}
  {recent&&<details><summary>Daily boarding totals and publication status</summary><div className="scroll"><table aria-label="Previous seven days of boardings">
    <thead><tr><th scope="col">New York date</th><th scope="col">Published boardings</th></tr></thead>
    <tbody>{recent.items.map((row:Row)=><tr key={row.date}><th scope="row">{row.date}</th>
      <td>{row.boardings==null?'Complete day not published':number(row.boardings)}</td></tr>)}</tbody>
  </table></div></details>}
  {recent?.reference_items?.length>0&&<details><summary>Earlier released boarding totals</summary><div className="scroll">
    <table aria-label="Earlier released boardings"><thead><tr><th scope="col">New York date</th><th scope="col">Published boardings</th></tr></thead>
    <tbody>{recent?.reference_items?.map((row:Row)=><tr key={row.date}><th scope="row">{row.date}</th><td>{number(row.boardings)}</td></tr>)}</tbody></table>
  </div></details>}
  <p className="caption">Source: MTA hourly ridership API.</p>
  {recent&&<HourlyCoverage days={[...recent.items,...recent.reference_items]} checkedAt={recent.checked_at} refreshing={refreshingHistory} refresh={()=>refreshHistory(value=>value+1)}/>}
  {selectedForecast&&<section aria-label="Registered date prediction">
    <h3>Prediction for a registered date</h3>
    <label>Registered forecast date<select value={selectedForecast.target_date} onChange={event=>setRegisteredDate(event.target.value)}>
      {registeredForRoute.map(row=><option key={row.target_date}>{row.target_date}</option>)}
    </select></label>
    <Metrics items={[{label:'Predicted boardings',value:selectedForecast.payload.prediction},{label:'Seasonal baseline',value:selectedForecast.payload.baseline}]}/>
    <p><strong>{forecastInputs.length} released input days</strong> ? Minimum required: 2 ? Data cutoff: {selectedForecast.payload.available_through??'Unavailable'}</p>
    <details><summary>Forecast inputs and issue time</summary>
     <p>Issued {new Date(selectedForecast.issued_at).toLocaleString(undefined,{timeZone:'America/New_York'})} New York time.</p>
     <ul>{forecastInputs.map((input:Row|string,index:number)=><li key={index}>{typeof input==='string'?input:`${input.date} ? ${number(input.rides)} boardings`}</li>)}</ul>
    </details>
  </section>}
  <h2><CalendarCheck size={20} aria-hidden="true"/> Next 7 days: boarding forecasts</h2>
  <p>Forecasts use complete days fetched from the MTA hourly ridership API. The next seven New York dates are checked independently, using only eligible same-weekday inputs after the release holdback. Issued pairs stay fixed and can be scored after the outcome matures.</p>
  <div className="filters"><label>Future service date<input type="date" value={date} min={tomorrowDate()} max={tomorrowDate(7)} onChange={e=>setDate(e.target.value)}/></label>
   <button type="button" disabled={busy||!date} onClick={()=>void submit(date)}>Register forecast pair</button>
   <button type="button" disabled={busy||!data} onClick={()=>void registerWeek()}>Register next 7 days</button></div>
  {(error||readError)&&<p role="alert" style={{whiteSpace:'pre-line'}}>{error||readError}</p>}{message&&<p role="status">{message}</p>}
  <label><input type="checkbox" checked={allRoutes} onChange={event=>setAllRoutes(event.target.checked)}/> Show all registered routes</label>
  {!data&&!readError&&<p role="status">Loading registered forecasts...</p>}
  <Metrics items={[{label:'Scored forecast pairs',value:scored.length},{label:'Candidate MAE',value:average('model_error')},{label:'Seasonal MAE',value:average('baseline_error')}]}/>
  <div className="scroll"><table><thead><tr>{['Route','Target','Issued (NY time)','Predicted boardings','Seasonal baseline','Actual boardings','Outcome status'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
  <tbody>{data?.items.map((row:Row)=><tr key={row.route+row.target_date}><th scope="row">{row.route}</th><td>{row.target_date}</td>
    <td>{new Date(row.issued_at).toLocaleString(undefined,{timeZone:'America/New_York'})}</td>
    <td>{number(row.payload.prediction)}</td><td>{number(row.payload.baseline)}</td>
    <td>{row.actual==null?'Pending release and scoring':number(row.actual)}</td><td>{row.actual!=null?'Scored':<button type="button" disabled={busy} onClick={()=>void submit(row.target_date,true,row.route)}>Score when mature</button>}</td>
  </tr>)}</tbody></table></div>
  {data?.items.length===0&&<p>{allRoutes?'No forecasts have been registered yet.':`No forecasts registered for ${route}. Select ?Show all registered routes? to inspect existing forecasts, or register a future date above.`}</p>}
 </div>;
}

export function HourlyBenchmark({route}:{route:string}){
 const [date,setDate]=useState('2026-09-15');
 const {data,error}=useRead('hourly-benchmark?'+new URLSearchParams({route,target_date:date||'2026-09-15'}));
 const comparison=data?.evaluation;
 return <div>
  <h2>Hourly boarding forecast benchmark</h2>
  <p>Historical evaluation. The candidate predicts route-hour boardings using released same-weekday, same-hour observations. Training ends August 17, and the held-out comparison covers September 2026. Deployment requires later prospective evaluation.</p>
  <label>Test date<input type="date" min="2026-09-01" max="2026-09-30" value={date} onChange={e=>setDate(e.target.value)}/></label>
  {error&&<p role="alert">{error}</p>}
  {!data&&!error&&<p role="status">Loading hourly benchmark...</p>}
  {data?.status==='unavailable'&&<p>{data.reason}</p>}
  {comparison&&<>
   <Metrics items={[{label:'Matched network test hours',value:comparison.matched},{label:'Candidate MAE (boardings/hour)',value:comparison.model_mae},{label:'Seasonal MAE (boardings/hour)',value:comparison.baseline_mae}]}/>
   <p className="notice">{comparison.baseline_mae<=comparison.model_mae?'The seasonal baseline has equal or lower error on this test. Keep it as the reference for this study.':'The candidate has lower historical error on the matched test set.'}</p>
   {comparison.route&&<p>{route} · {number(comparison.route.matched,0)} matched hours. Candidate MAE {number(comparison.route.model_mae,2)}, seasonal MAE {number(comparison.route.baseline_mae,2)}.</p>}
   {data.profile.length?<><ResponsiveContainer width="100%" height={245}><LineChart data={data.profile}>
    <CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="hour" tickFormatter={hour=>hour+':00'}/><YAxis/><Tooltip/><Legend/>
    <Line dataKey="boardings" name="Observed" stroke="#087f8c" dot={false}/><Line dataKey="prediction" name="Candidate" stroke="#6d28d9" dot={false}/><Line dataKey="baseline" name="Seasonal" stroke="#a86510" dot={false}/>
   </LineChart></ResponsiveContainer>
   <div className="scroll"><table><thead><tr>{['Hour','Observed','Candidate','Seasonal baseline','Scheduled departures'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{data.profile.map((row:Row)=><tr key={row.hour}><th scope="row">{row.hour}:00</th><td>{number(row.boardings)}</td><td>{number(row.prediction)}</td><td>{number(row.baseline)}</td><td>{number(row.scheduled_departures)}</td></tr>)}</tbody>
   </table></div></>:<p>No benchmark observations for this route and date.</p>}
  </>}
 </div>;
}

const timetableFields=[
 ['first_minute','First start (minutes after midnight)',360],['last_minute','Last start (minutes after midnight)',1200],
 ['headway_minutes','Outbound headway (min)',20],['outbound_minutes','Outbound running time (min)',45],['inbound_minutes','Inbound running time (min)',45],
 ['terminal_layover_minutes','Terminal layover (min)',8],['origin_layover_minutes','Origin layover (min)',8],['depot_travel_minutes','One-way depot travel (min)',15],
 ['fleet_limit','Fleet limit',8],['driver_limit','Driver limit',8],['max_duty_minutes','Maximum duty (min)',540],
 ['max_driving_minutes','Maximum driving (min)',450],['hourly_cost','Cost per duty hour (USD)',110],['budget','Duty budget (USD)',9000],
] as const;
const clock=(minutes:number):string=>minutes<0?'−'+clock(-minutes):String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');

function TimetableReview({route,serviceDate}:{route:string;serviceDate?:string}){
 const [date,setDate]=useState(()=>serviceDate||tomorrowDate());
 const [values,setValues]=useState<Record<string,string>>(()=>Object.fromEntries(timetableFields.map(([key,,value])=>[key,String(value)])));
 const [scenarioId,setScenarioId]=useState('');
 const [confirmed,confirm]=useState(false);
 const [revision,refresh]=useState(0);
 const [selected,select]=useState('');
 const [reason,setReason]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [message,notify]=useState('');
 const {data,error:readError}=useRead('timetables?route='+encodeURIComponent(route),revision);
 const plan=data?.items.find((row:Row)=>row.id===selected)??data?.items[0];
 const checks=plan?.payload.validation;
 async function action(decision?:'approved'|'returned'){
  setBusy(true);setError('');notify('');
  try{
   if(decision){
    await pilotApi('timetables/'+plan.id+'/decision',{decision,reason});
    setReason('');notify('Review decision recorded.');
   }else{
    const saved=await pilotApi('timetables',{route,service_date:date,scenario_id:scenarioId.trim()||null,...Object.fromEntries(Object.entries(values).map(([k,v])=>[k,Number(v)]))});
    select(saved.id);notify('Timetable proposal saved for review.');
   }
   refresh(value=>value+1);
  }catch(e){setError((e as Error).message)}
  finally{setBusy(false)}
 }
 return <div className="pilot-timetable"><h2><ClipboardCheck size={20} aria-hidden="true"/> Timetable review</h2>
  {(error||readError)&&<p role="alert" style={{whiteSpace:'pre-line'}}>{error||readError}</p>}{message&&<p role="status">{message}</p>}
  {!plan&&<p>No proposals for {route} yet.</p>}
  {plan&&checks&&<>
   <label>Saved proposal<select value={plan.id} onChange={e=>{select(e.target.value);setReason('')}}>{data?.items.map((row:Row)=><option key={row.id} value={row.id}>{row.service_date} · {row.id.slice(0,8)}</option>)}</select></label>
   <p className="caption">Review status: {plan.decision || "Awaiting decision"}</p>
   <h3>{checks.feasible_under_entered_limits?'Passes the entered limits':'Constraints need review'}</h3>
   <Metrics items={[{label:'Scheduled departures (both directions)',value:checks.trips.length*2},{label:'Vehicles',value:checks.required_vehicles},{label:'Fixed driver duties',value:checks.required_drivers},{label:'Estimated duty cost (USD)',value:checks.estimated_cost}]}/>
   {checks.issues.length>0&&<ul className="notice">{checks.issues.map((issue:string)=><li key={issue}>{issue}</li>)}</ul>}
   <details><summary>Validation assumptions</summary><p>{checks.assumptions.join(' ')}</p></details>
   {plan.payload.linked_scenario&&<p>Linked scenario <strong>{plan.payload.linked_scenario.id}</strong> ? {number(plan.payload.linked_scenario.payload.proposed?.scheduled_trips)} proposed departures in the scenario.</p>}
   <AnalysisSwitch label="Timetable details" panels={[
    {label:'Departures',content:<div className="scroll"><table><thead><tr><th>Block</th><th>Outbound</th><th>Inbound</th></tr></thead>
      <tbody>{checks.trips.map((trip:Row)=><tr key={trip.outbound_departure}><td>{trip.block}</td><td>{clock(trip.outbound_departure)}</td><td>{clock(trip.inbound_departure)}</td></tr>)}</tbody></table></div>},
    {label:'Vehicle and driver duties',content:<div className="scroll"><table><thead><tr><th>Block</th><th>Duty start</th><th>Duty end</th><th>Duty minutes</th><th>Driving minutes</th><th>Issues</th></tr></thead>
      <tbody>{checks.duties.map((duty:Row)=><tr key={duty.block}><td>{duty.block}</td><td>{clock(duty.start)}</td><td>{clock(duty.end)}</td><td>{duty.duty_minutes}</td><td>{duty.driving_minutes}</td><td>{duty.violations.join(', ')||'None under entered limits'}</td></tr>)}</tbody></table></div>},
   ]}/>
   <button type="button" onClick={()=>downloadCsv('timetable-'+plan.id+'.csv',[
    ['proposal_id','route','service_date','block','outbound_departure','inbound_departure','review_status'],
    ...checks.trips.map((trip:Row)=>[plan.id,plan.route,plan.service_date,trip.block,clock(trip.outbound_departure),clock(trip.inbound_departure),plan.decision||'pending']),
   ])}><Download size={16} aria-hidden="true"/> Export timetable</button>
   {plan.decision?<p><strong>Decision: {plan.decision}</strong> · {plan.reviewer}. {plan.reason}</p>:<>
    <label>Decision note<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={1000}/></label>
    <div className="actions"><button type="button" disabled={busy||!reason.trim()||!checks.feasible_under_entered_limits} onClick={()=>void action('approved')}>Approve for pilot review</button>
    <button type="button" disabled={busy||!reason.trim()} onClick={()=>void action('returned')}>Return for revision</button></div>
   </>}
  </>}
  <details className="pilot-new-timetable">
   <summary>Create timetable proposal</summary>
   <p className="caption">Test a two-direction service with one fixed driver duty per vehicle.</p>
   <form onSubmit={event=>{event.preventDefault();void action()}}>
    <div className="filters">
     <label>Service date<input required type="date" value={date} onChange={e=>{confirm(false);setDate(e.target.value)}}/></label>
     <label>Saved scenario ID (optional)<input value={scenarioId} maxLength={36} onChange={e=>{confirm(false);setScenarioId(e.target.value)}}/></label>
    </div>
    {[
     {label:'Departures and running times', fields:timetableFields.slice(0,5)},
     {label:'Layovers and depot travel', fields:timetableFields.slice(5,8)},
     {label:'Fleet, duties and budget', fields:timetableFields.slice(8)},
    ].map(group=><fieldset key={group.label}>
     <legend>{group.label}</legend>
     <div className="filters">
      {group.fields.map(([key,label])=><label key={key}>{label}
       <input required type="number" min={key==='headway_minutes'?1:0} step={key==='hourly_cost'||key==='budget'?'0.01':'1'}
        value={values[key]} onChange={e=>{confirm(false);setValues({...values,[key]:e.target.value})}}/>
       {(key==='first_minute'||key==='last_minute')&&values[key]!==''&&<small className="caption">{clock(Number(values[key]))} service time</small>}
      </label>)}
     </div>
    </fieldset>)}
    <label className="toggle"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/> Use these figures as planning assumptions.</label>
    <button disabled={busy||!confirmed}>{busy?'Checking?':'Check and save proposal'}</button>
   </form>
  </details>
 </div>;
}

export default function PilotWorkspace({route,serviceDate}:{route:string;serviceDate?:string}){
 return <AnalysisSwitch label="Planning pilot" panels={[
  {label:'Timetable review',content:<TimetableReview key={route+serviceDate} route={route} serviceDate={serviceDate}/>},
  {label:'Feed and account status',content:<FeedStatus/>},
 ]}/>;
}
