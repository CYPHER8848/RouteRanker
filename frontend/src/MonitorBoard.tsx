import {useEffect,useId,useRef,useState} from 'react';
import HourReview from "./HourReview";
import {Area,AreaChart,ReferenceLine,CartesianGrid,Legend,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import {Metrics,number,type Row} from './PlanningCards';

const iso=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const plus=(s:string,n:number)=>{const d=new Date(s+'T12:00:00');d.setDate(d.getDate()+n);return iso(d)};
const label=(s:string)=>new Date(s+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short'});
const defaultSource=()=>plus('2026-07-20',(new Date().getDay()+6)%7);

const weekday=(value:string)=>new Date(value+'T12:00:00').getDay();
const sourceDates=Array.from({length:30},(_,index)=>plus('2026-07-01',index));
function matchingSource(display:string, previousSource:string){
 const anchor=Date.parse(previousSource);
 return sourceDates.filter(day=>weekday(day)===weekday(display))
  .sort((a,b)=>Math.abs(Date.parse(a)-anchor)-Math.abs(Date.parse(b)-anchor))[0];
}
function matchingDisplay(source:string, previousDisplay:string){
 const delta=(weekday(source)-weekday(previousDisplay)+7)%7;
 return plus(previousDisplay,delta>3?delta-7:delta);
}

export default function MonitorBoard({route,refreshKey=0,selectedHour,onHour,onSelectRoute,view,resultView,onResultView,active}:{route:string;refreshKey?:number;selectedHour:number|null;onHour:(hour:number)=>void;onSelectRoute:(route:string)=>void;active:boolean;view:"hour"|"trends";resultView:"chart"|"table";onResultView:(mode:"chart"|"table")=>void}){
 const dateHelpId=useId();
 const [showDateHelp,setShowDateHelp]=useState(false);
 const[source,S]=useState(defaultSource),[display,D]=useState(()=>iso(new Date())),[hour,H]=useState(()=>new Date().getHours());
 const[data,R]=useState<Row|null>(null),[error,E]=useState(''),[busy,B]=useState(false),[playing,P]=useState(false),[speed,V]=useState(5),[snapshot,X]=useState<Row|null>(null);
 useEffect(()=>{if(!active)P(false)},[active]);
 const sequence=useRef(0),pending=useRef(false);
 const key=JSON.stringify([route,source,display,refreshKey]);const current=useRef(key);current.current=key;
 useEffect(()=>{const controller=new AbortController();const token=++sequence.current;P(false);R(null);X(null);E('');B(true);
  const q=new URLSearchParams({source_date:source,display_date:display,completed_hours:String(hour)});
  fetch('/api/monitor/'+encodeURIComponent(route)+'?'+q,{signal:controller.signal}).then(async response=>{const x=await response.json();if(!response.ok)throw Error(x.detail||'Playback unavailable');if(token===sequence.current)R(x)}).catch(e=>{if(e.name!=='AbortError'&&token===sequence.current)E(String(e))}).finally(()=>{if(token===sequence.current)B(false)});
  return()=>controller.abort()
 },[route,source,display,refreshKey]);
 const save=async(nextHour=hour,nextSource=source,nextDisplay=display)=>{
  if(pending.current)return;pending.current=true;const requested=current.current;B(true);E('');
  try{const response=await fetch('/api/monitor-snapshots',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({route,source_date:nextSource,display_date:nextDisplay,completed_hours:nextHour})});const x=await response.json();if(!response.ok)throw Error(x.detail||'Snapshot could not be saved');if(current.current===requested){R(x);X(x.snapshot);H(nextHour);onHour(Math.max(0,nextHour-1));if(nextHour>=24)P(false);return x}}
  catch(e){if(current.current===requested){E(String(e));P(false)}}finally{pending.current=false;if(current.current===requested)B(false)}
 };
 const step=async()=>{if(hour>=24){P(false);return}await save(hour+1)};
 useEffect(()=>{if(!active||!playing||busy)return;const timer=setTimeout(()=>{if(hour<24)void step();else P(false)},speed*1000);return()=>clearTimeout(timer)},[active,playing,busy,hour,speed,route,source,display]);
 const changeSource=(value:string)=>{
  if(value<'2026-07-01'||value>'2026-07-30')return;
  P(false);S(value);D(matchingDisplay(value,display));
 };
 const changeDisplay=(value:string)=>{
  if(!value||!Number.isFinite(Date.parse(value)))return;
  P(false);D(value);S(matchingSource(value,source));
 };
 const start=async()=>{const x=await save();if(x&&hour<24)P(true)};
 let runningTotal=0;
 const progression=(data?.today_hourly??[]).map((row:Row)=>{
   const released=row.hour<hour;
   if(released&&row.boardings!=null)runningTotal+=row.boardings;
   return {hour:row.hour,boardings:released?row.boardings:null,cumulative:released&&row.boardings!=null?runningTotal:null};
 });
 const latest=progression.find((row:Row)=>row.hour===hour-1);
 const summary=data?.summary;const tomorrow=data?.next_day_forecast;
 return <>
  <section className="monitor-heading"><div className="section-heading"><div><h2>{view==="hour"?"Playback controls":"Ridership trends"}</h2></div><span className="playback-badge"><i/>Historical playback</span></div>

   <div className="monitor-clock"><div><span className="playback-date-label">Display day <button type="button" className="playback-date-help" aria-label="Why can these dates differ?"
    aria-expanded={showDateHelp} aria-controls={dateHelpId} onClick={()=>setShowDateHelp(!showDateHelp)}>?</button></span><strong>{label(display)}</strong></div><div><span>Original source day</span><strong>{label(source)}</strong></div><div><span>Hours replayed</span><strong>00:00–{String(hour).padStart(2,'0')}:00</strong></div></div>
   <div id={dateHelpId} hidden={!showDateHelp} className="notice">
    <p><strong>Historical source date</strong> is the day the boarding data came from.</p>
    <p><strong>Display date</strong> is the date label used for playback. It defaults to today, and the source is matched to the same weekday. All recorded boardings come from the source date. Set both dates to the same day to replay it under its original date.</p>
   </div>
   <p className="caption">Date-shifted historical observations, not a live passenger feed. Source clock: America/New_York. Every snapshot keeps both date labels. The daily model retains its reporting holdback; recent displayed hours are not model inputs.</p>
   <div className="actions"><button disabled={busy||hour>=24} onClick={()=>playing?P(false):void start()}>{playing?'Pause playback':'Start hourly playback'}</button><button disabled={busy||playing||hour>=24} onClick={()=>void step()}>Next hour</button><button disabled={busy} onClick={()=>void save()}>Save 14-day snapshot</button></div>
   <details><summary>Playback dates and speed</summary><div className="filters"><label>Historical source date<input type="date" min="2026-07-01" max="2026-07-30" value={source} onChange={e=>changeSource(e.target.value)}/></label><label>Display date<input type="date" value={display} onChange={e=>changeDisplay(e.target.value)}/></label><label>Seconds per replay hour<select value={speed} onChange={e=>V(Number(e.target.value))}>{[2,5,10,30].map(s=><option value={s} key={s}>{s} seconds</option>)}</select></label><button disabled={busy||playing} onClick={()=>void save(0)}>Restart day at 00:00</button></div><p className="caption">Changing either date automatically aligns the other to the same weekday. Source dates are July 1?30, 2026. Forecasts target the following day.</p></details>
  </section>
  {busy&&<p role="status">Updating playback evidence...</p>}{error&&<p role="alert" className="error">{error}</p>}
  {data&&summary&&<>
   {view==="trends"&&<section className="replay-progress" data-playing={playing} aria-label="Hourly replay progress">
     <div className="section-heading"><h2>{route} day unfolding</h2><span className="badge">{busy?'Fetching observations':playing?'Playing':hour===24?'Day complete':'Paused'}</span></div>
     <p>Source day {source} / New York time</p>
     <div className="replay-hour-strip" aria-label="Revealed hours">{Array.from({length:24},(_,h)=><span key={h} title={String(h).padStart(2,'0')+':00'} data-revealed={h<hour} data-current={h===hour-1}>{h%4===0?h:''}</span>)}</div>
     <p aria-live="polite">Revealed through <strong>{String(hour).padStart(2,'0')}:00</strong> / 24:00. {hour>0?<>Latest hour <strong key={source+hour} className="replay-value">{number(latest?.boardings,0)}</strong> boardings.</>:'Press Start hourly playback or Next hour to reveal observations.'}</p>
     <ol key={source+'flow'+hour} className="replay-flow" aria-label="How hourly observations update ridership">
       <li><span>Replay clock</span><strong>{String(hour).padStart(2,'0')}:00</strong><small>{source}</small></li>
       <li><span>Latest recorded hour</span><strong>{number(latest?.boardings,0)}</strong><small>{hour>0?String(hour-1).padStart(2,'0')+':00 to '+String(hour).padStart(2,'0')+':00':'Awaiting first hour'}</small></li>
       <li><span>Sum of available hours</span><strong>{number(summary.today_so_far,0)}</strong><small>{summary.observed_completed_hours} observed hours</small></li>
       <li><span>Ridership trend</span><strong>Day so far</strong><small>Purple point in Ridership trends</small></li>
     </ol>
     <p className="caption">A revealed hour contributes its boarding estimate to the running total. That same total updates the partial-day point in the ridership trend.</p>

     <h3>Boardings accumulated through the day</h3>
     <ResponsiveContainer width="100%" height={220}><AreaChart data={progression}>
       <CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="hour" type="number" domain={[0,23]} ticks={[0,4,8,12,16,20,23]} tickFormatter={h=>String(h).padStart(2,'0')+':00'}/><YAxis width={60}/><Tooltip labelFormatter={h=>String(h).padStart(2,'0')+':00'} />
       <Area dataKey="cumulative" name="Recorded boardings so far" stroke="#087f8c" fill="#c8eae5" strokeWidth={3} connectNulls={false} isAnimationActive={false}/>
       {hour>0&&<ReferenceLine x={hour-1} stroke="#7c3aed" strokeDasharray="4 3"/>}
     </AreaChart></ResponsiveContainer>
     <p className="caption">Each step reveals the next recorded hour. Missing observations remain gaps. The running total covers available hours.</p>
   </section>}
   {view==="hour"&&<HourReview key={route+source} route={route} date={source} rows={data.today_hourly} selected={selectedHour??Math.max(0,hour-1)} onHour={onHour} priorities={data.review_hours??[]} onRoute={onSelectRoute} resultView={resultView} onResultView={onResultView}/>}
   {snapshot&&<details><summary>Saved snapshot and download</summary><section className="snapshot-ready"><div><small>SNAPSHOT SAVED</small><h3>Two weeks of evidence, kept separately.</h3><p className="caption">{snapshot.directory}</p><p>14 daily rows, prior hourly history, completed hours from this playback day and saved daily forecasts. Each file has an integrity hash.</p></div><a className="download-button" href={snapshot.download_url}>Download snapshot ZIP</a></section></details>}
   {view==="trends"&&<>
   <Metrics items={[{label:'Today so far',value:summary.today_so_far,hint:`${summary.observed_completed_hours}/${hour} completed hours have usable observations`},{label:'Last seven completed days',value:summary.last_seven_total,hint:`${summary.last_seven_observed_days}/7 dates available`},{label:'Change from previous week',value:summary.week_change_percent==null?'Unavailable':number(summary.week_change_percent,1)+'%',hint:'Same seven-day calendar windows'},{label:'Tomorrow: daily forecast',value:tomorrow.prediction==null?null:Math.round(tomorrow.prediction),hint:tomorrow.prediction==null?'Start playback or save a snapshot':label(plus(display,1))+' · experimental boardings/day'}]}/>
   <div><section><div className="section-heading"><div><small>SEVEN COMPLETED DAYS</small><h2>How has ridership changed?</h2></div></div><p className="caption">Daily published boarding estimates. Missing observations remain gaps; today's partial total is shown separately.</p><div className="hour-result-switch" role="group" aria-label="Trend display">{(['chart','table'] as const).map(mode=><button key={mode} aria-pressed={resultView===mode} onClick={()=>onResultView(mode)}>{mode==='chart'?'Chart':'Table'}</button>)}</div>{resultView==='chart'?<ResponsiveContainer width="100%" height={240}><LineChart data={[...data.last_seven_days,{display_date:display,source_date:source,partial_boardings:summary.observed_completed_hours>0?summary.today_so_far:null}]}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="display_date" tickFormatter={d=>new Date(d+'T12:00:00').toLocaleDateString(undefined,{weekday:'short'})}/><YAxis width={65}/><Tooltip labelFormatter={(v,_p)=>`${label(String(v))} · source ${v===display?source:data.last_seven_days.find((x:Row)=>x.display_date===v)?.source_date}`} formatter={(v:any)=>number(v,0)}/><Legend height={48} wrapperStyle={{fontSize:11,lineHeight:"20px"}}/><Line isAnimationActive={false} dataKey="boardings" name="Last seven days" stroke="#087f8c" strokeWidth={3} dot={{r:3}} connectNulls={false}/><Line isAnimationActive={false} dataKey="partial_boardings" name="Replayed day so far (partial)" stroke="#7c3aed" strokeWidth={3} dot={{r:7}} connectNulls={false}/><Line isAnimationActive={false} dataKey="previous_week_boardings" name="Previous week" stroke="#a5b7c8" strokeDasharray="5 5" dot={false} connectNulls={false}/></LineChart></ResponsiveContainer>:<div className="scroll"><table aria-label="Seven day ridership comparison"><thead><tr><th>Source date</th><th>Boardings</th><th>Previous week</th></tr></thead><tbody>{data.last_seven_days.map((item:Row)=><tr key={item.source_date}><th>{item.source_date}</th><td>{number(item.boardings,0)}</td><td>{number(item.previous_week_boardings,0)}</td></tr>)}</tbody></table></div>}</section>
   </div>
   {summary.missing_completed_hours>0&&<p className="notice">{summary.missing_completed_hours} completed hours are missing or withheld. The displayed total covers usable hours only; it is not a complete-day count.</p>}
   <details><summary>Observation records, dates and provenance</summary><p>Both display and original source dates are retained in the separate CSV files.</p><pre>{JSON.stringify({context:data.context,daily_history:data.daily_history,today_forecast:data.today_forecast},null,2)}</pre></details>
   </>}
  </>}
 </>
}
