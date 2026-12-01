import {WorkspaceSkeleton} from './RouteSkeleton';
import AnalysisSwitch from './AnalysisSwitch';
import {useEffect,useState} from 'react';
import {ResponsiveContainer,BarChart,Bar,Cell,LineChart,Line,XAxis,YAxis,Tooltip,CartesianGrid,Legend} from 'recharts';
import {Metrics,number} from './PlanningCards';
type Row=Record<string,any>;
export default function HourlyDemand({route,start,end,daytype,context,compact=false,selectedHour,onHour,onUseAvailablePeriod,minimumDates=5,indicator}:{route:string;start:string;end:string;daytype:string;context:string;compact?:boolean;selectedHour?:number|null;onHour?:(hour:number)=>void;onUseAvailablePeriod?:()=>void;minimumDates?:number;indicator?:'boardings'|'balance'}){
 const [data,D]=useState<Row|null>(null),[error,E]=useState(''),[loading,L]=useState(false),[minimum,M]=useState(minimumDates);
 useEffect(()=>{const controller=new AbortController();D(null);E('');L(true);const q=new URLSearchParams({start_date:start,end_date:end,day_type:daytype,minimum_days:String(minimum)});fetch('/api/routes/'+encodeURIComponent(route)+'/hourly?'+q+context,{signal:controller.signal}).then(async r=>{const x=await r.json();if(!r.ok)throw Error(x.detail||'Hourly evidence could not be loaded');D(x)}).catch(e=>{if(e.name!=='AbortError')E(String(e))}).finally(()=>{if(!controller.signal.aborted)L(false)});return()=>controller.abort()},[route,start,end,daytype,context,minimum]);
 const download=()=>{if(!data)return;const q=new URLSearchParams({start_date:start,end_date:end,day_type:daytype,minimum_days:String(minimum),download:'true'});const a=document.createElement('a');a.href='/api/routes/'+encodeURIComponent(route)+'/hourly?'+q+context;document.body.appendChild(a);a.click();a.remove()};
 const [localHour,setLocalHour]=useState<number|null>(null);
 const setSelectedHour=onHour??setLocalHour;
 const [displayView,setDisplayView]=useState<"chart"|"table">("chart");
 const [localRidershipView,setRidershipView]=useState<'boardings'|'balance'|'intensity'>('boardings');
 const ridershipView=indicator??localRidershipView;
 const summary=data?.summary;
 const activeHour=selectedHour??localHour??summary?.peak_hour??0;
 const selected=data?.profile?.find((row:Row)=>row.hour===activeHour);
 const hourLabel=(hour:number)=>String(hour).padStart(2,'0')+':00';
const heat=data?.heatmap||[];const maximum=Math.max(1,...heat.map((r:Row)=>r.mean_boardings??0));
 const patterns=Array.from({length:24},(_,hour)=>{const row:Row={hour};for(const day of ['Weekday','Saturday','Sunday'])row[day]=data?.day_type_profiles?.find((x:Row)=>x.hour===hour&&x.day_type===day)?.mean_boardings??null;return row});
 const review=(data?.service_balance||[]).filter((r:Row)=>r.share_difference_points>0).sort((a:Row,b:Row)=>b.share_difference_points-a.share_difference_points).slice(0,3);
 const supportedDays=['Weekday','Saturday','Sunday'].filter(day=>patterns.some(row=>row[day]!=null));
 const populatedHeat=heat.some((cell:Row)=>cell.mean_boardings!=null);
 const largestSample=(rows:Row[])=>Math.max(0,...rows.map(row=>row.observed_days??0));
 const explainCoverage=(sample:number)=>sample
  ? `The largest group has ${sample} observed dates. This view requires ${minimum} dates per group. Widen Period filters or lower the minimum in Analysis settings.`
  : 'No observations match these dates and day types. Check Period filters and the reporting cutoff if replay is active.';
 return <>{!compact&&<section><div className="section-heading"><div><small>OBSERVED TIME-OF-DAY PATTERNS</small><h2>Hourly demand - {route}</h2></div><label>Minimum dates per hour<input type="number" min="1" max="366" value={minimum} onChange={e=>M(Math.max(1,Math.min(366,Number(e.target.value)||1)))}/></label></div><p>Explore when riders board and how scheduled service is distributed. Observations cover July-September 2026, in New York local time. Both directions are combined.</p><p className="caption">Use the date and day-type controls above. Missing values are kept unavailable. Hourly boarding counts are not simultaneous vehicle loads.</p></section>}
 {loading&&<WorkspaceSkeleton label="Loading hourly evidence"/>}{error&&<div role="alert" className="error">{error}</div>}
 {data&&summary&&<>{!compact&&<Metrics items={[{label:'Source dates in selection',value:summary.observed_dates},{label:'Highest mean demand hour',value:summary.peak_hour==null?'Unavailable':String(summary.peak_hour).padStart(2,'0')+':00',hint:summary.peak_mean_boardings==null?'Insufficient observations':number(summary.peak_mean_boardings)+' boardings/hour'},{label:'Complete paired dates',value:summary.complete_paired_dates,hint:'Common 24-hour demand/service dates'},{label:'Missing or withheld hours',value:summary.missing_or_withheld_hours,hint:'Not filled with zero'}]}/>}
 {!compact&&summary.positive_demand_zero_service_hours>0&&<p className='notice'>{summary.positive_demand_zero_service_hours} hours have positive boarding estimates and zero scheduled service hours. They require source review and are excluded from complete-date share comparisons.</p>}
 {!data.profile.length?<section><h2>No hourly evidence for this selection</h2><p>Hourly observations cover July?September 2026. Load the available historical period to explore demand patterns.</p>{onUseAvailablePeriod&&<button type="button" onClick={onUseAvailablePeriod}>Show available hourly data</button>}{context&&<p className="caption">This opens historical observations and applies all day types.</p>}</section>:<>
 {compact&&<section className="ridership-indicators">
  <div className="section-heading">
   <h2>Ridership and scheduled service</h2>
   <button type="button" onClick={download}>Export hourly evidence</button>
  </div>
  {!indicator&&<div className="hour-result-switch" role="group" aria-label="Ridership indicator">
   {([['boardings','Boardings'],['balance','Demand and service'],['intensity','Boardings per bus-hour']] as const).map(([key,label])=>
    <button key={key} type="button" aria-pressed={ridershipView===key} onClick={()=>setRidershipView(key)}>{label}</button>)}
  </div>}
  <Metrics items={[
   {label:'Observed dates',value:summary.observed_dates},
   {label:'Complete demand and service dates',value:summary.complete_paired_dates},
  ]}/>
  <p className="caption">Both directions combined. Occupancy requires onboard loads and vehicle capacities. Passenger kilometres require load and distance by segment.</p>
  {ridershipView==='balance'&&<><h3>Hourly shares on the same complete dates</h3>
   {data.service_balance?.some((row:Row)=>row.demand_share_percent!=null&&row.service_share_percent!=null)?
    <ResponsiveContainer width="100%" height={220}><BarChart data={data.service_balance}>
     <CartesianGrid vertical={false}/><XAxis dataKey="hour"/><YAxis unit="%"/><Tooltip labelFormatter={hourLabel}/><Legend/>
     <Bar dataKey="demand_share_percent" name="Share of boardings (%)" fill="#087f8c" isAnimationActive={false}/>
     <Bar dataKey="service_share_percent" name="Share of scheduled bus-hours (%)" fill="#8eb8bf" isAnimationActive={false}/>
    </BarChart></ResponsiveContainer>:<p className="notice">No complete paired dates for this selection.</p>}
  </>}
  {ridershipView==='intensity'&&<><h3>Boardings per scheduled bus-hour</h3>
   {data.profile.some((row:Row)=>row.boardings_per_scheduled_hour!=null)?
    <ResponsiveContainer width="100%" height={220}><BarChart data={data.profile}>
     <CartesianGrid vertical={false}/><XAxis dataKey="hour"/><YAxis/><Tooltip labelFormatter={hourLabel}/>
     <Bar dataKey="boardings_per_scheduled_hour" name="Boardings per scheduled bus-hour" fill="#087f8c" isAnimationActive={false}/>
    </BarChart></ResponsiveContainer>:<p className="notice">No usable paired demand and positive scheduled service for this selection.</p>}
  </>}
 </section>}
 {(!compact||ridershipView==='boardings')&&<section className="hour-inspector">
 <h2>{compact?(start===end?'Boardings by hour':'Period average by hour'):'When does demand peak?'}</h2>
 <p className="caption">{route} ? {data.context.effective_end===end?start+' to '+end:start+' to '+data.context.effective_end} ? {daytype==='All'?'All days':daytype} ? New York time</p>
 <p className="caption">Choose an hour to inspect its matched demand and service. Period averages use usable observations within the selected period.</p>
 <div className="hour-result-switch" role="group" aria-label="Period average display">{(['chart','table'] as const).map(mode=><button key={mode} aria-pressed={displayView===mode} onClick={()=>setDisplayView(mode)}>{mode==='chart'?'Chart':'Table'}</button>)}</div>{displayView==='chart'? <ResponsiveContainer width="100%" height={compact?175:280}><BarChart data={data.profile}>
  <CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="hour" ticks={[0,6,12,18,23]} tickFormatter={h=>String(h).padStart(2,'0')}/>
  <YAxis width={42}/><Tooltip formatter={(v:any)=>number(v)} labelFormatter={hourLabel}/>
  <Bar isAnimationActive={false} dataKey="mean_boardings" name="Mean boardings" fill="#087f8c">
   {data.profile.map((row:Row)=><Cell key={row.hour} fill={row.hour===activeHour?'var(--chart-1)':'var(--chart-muted)'} cursor="pointer" onClick={()=>setSelectedHour(row.hour)}/>)}
  </Bar>
 </BarChart></ResponsiveContainer>:<div className="scroll"><table aria-label="Period average hourly ridership"><thead><tr><th>Hour</th><th>Mean boardings</th><th>Observed dates</th><th>Matched dates</th><th>Bus-hours</th></tr></thead><tbody>{data.profile.map((row:Row)=><tr key={row.hour}><th>{hourLabel(row.hour)}</th><td>{number(row.mean_boardings)}</td><td>{row.observed_days}</td><td>{row.matched_days}</td><td>{number(row.mean_scheduled_hours,2)}</td></tr>)}</tbody></table></div>}
 <label>Inspect hour<select value={activeHour} onChange={event=>setSelectedHour(Number(event.target.value))}>
  {data.profile.map((row:Row)=><option key={row.hour} value={row.hour}>{hourLabel(row.hour)}</option>)}
 </select></label>
 {selected&&<div className="hour-comparison" aria-live="polite">
  <div><strong>{number(selected.matched_days>=minimum?selected.paired_boardings/selected.matched_days:null)}</strong><span>Mean boardings</span></div>
  <div><strong>{number(selected.mean_scheduled_hours,2)}</strong><span>Mean scheduled bus-hours</span></div>
  <p className="caption">{hourLabel(activeHour)} ? {selected.matched_days} matched dates. Both values use those same dates. {selected.matched_days<minimum?'At least '+minimum+' matched dates required.':''}</p>
 </div>}
 </section>}
 {(!compact||indicator==='boardings')&&<AnalysisSwitch label="Hourly demand analysis" panels={[
  {label:'Demand patterns',content:<> <section><h2>Weekday and weekend demand</h2><p className="caption">Each series uses its own observed dates; unavailable groups remain gaps. The day-type filter applies to this chart too.</p>{supportedDays.length?<ResponsiveContainer width="100%" height={290}><LineChart data={patterns}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="hour"/><YAxis/><Tooltip/><Legend/>{[['Weekday','#087f8c'],['Saturday','#e9973e'],['Sunday','#8367b0']].filter(([day])=>supportedDays.includes(day)).map(([day,color])=><Line isAnimationActive={false} key={day} dataKey={day} stroke={color} connectNulls={false} dot={false}/>)}</LineChart></ResponsiveContainer>:<p className="notice">{explainCoverage(largestSample(data.day_type_profiles??[]))}</p>}</section>
 <section><h2>Weekly demand rhythm</h2><p className="caption">Mean boardings by weekday and hour. Grey cells have fewer than {minimum} observations or no data.</p>{populatedHeat?<div className="scroll"><table className="hourly-heatmap"><thead><tr><th>Day / hour</th>{Array.from({length:24},(_,h)=><th key={h}>{h}</th>)}</tr></thead><tbody>{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((day,d)=><tr key={day}><th>{day}</th>{Array.from({length:24},(_,h)=>{const cell=heat.find((x:Row)=>x.weekday===d&&x.hour===h);const value=cell?.mean_boardings;return <td key={h} aria-label={`${day} ${h}:00 ${value==null?'unavailable':number(value)+' boardings'}`} title={`${day} ${h}:00: ${number(value)}; ${cell?.observed_days||0} dates`} style={{background:value==null?'#e7ecef':`rgba(8,127,140,${.08+.85*value/maximum})`,color:value!=null&&value/maximum>.55?'white':'#193047'}}>{value==null?'--':Math.round(value)}</td>})}</tr>)}</tbody></table></div>:<p className="notice">{explainCoverage(largestSample(heat))}</p>}</section>
 <section><h2>Does scheduled service follow the demand pattern?</h2><p>Demand and scheduled-service-hour shares use the same complete 24-hour dates: <b>{summary.complete_paired_dates}</b>. Shares are withheld below the minimum sample requirement.</p><ResponsiveContainer width="100%" height={290}><LineChart data={data.service_balance}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="hour"/><YAxis unit="%"/><Tooltip formatter={(v:any)=>number(v,2)+'%'}/><Legend/><Line isAnimationActive={false} dataKey="demand_share_percent" name="Share of observed boardings" stroke="#087f8c" dot={false}/><Line isAnimationActive={false} dataKey="service_share_percent" name="Share of scheduled service hours" stroke="#e9973e" dot={false}/></LineChart></ResponsiveContainer>{review.length>0&&<p className="notice">Hours to investigate: {review.map((r:Row)=>`${r.hour}:00 (+${number(r.share_difference_points,2)} percentage points)`).join(', ')}. These have higher demand share than service-hour share; this does not establish inadequate capacity.</p>}</section>
</>},
  {label:'Observation records',content:<><div className="scroll"><table><thead><tr><th>Hour</th><th>Observed dates</th><th>Mean boardings</th><th>Paired dates</th><th>Boardings / scheduled hour</th></tr></thead><tbody>{data.profile.map((r:Row)=><tr key={r.hour}><td>{r.hour}:00</td><td>{r.observed_days}</td><td>{number(r.mean_boardings)}</td><td>{r.matched_days}</td><td>{number(r.boardings_per_scheduled_hour)}</td></tr>)}</tbody></table></div><button onClick={download}>Download hourly evidence</button></>},
  {label:'Coverage and sources',content:<><pre>{JSON.stringify({summary:data.summary,sources:data.sources,context:data.context},null,2)}</pre></>},
  {label:'Analysis settings',content:<><label>Minimum dates per hour<input type="number" min="1" max="366" value={minimum} onChange={e=>M(Math.max(1,Math.min(366,Number(e.target.value)||1)))}/></label></>},
 ]}/>}</>}</>}

 </>
}
