import {Download} from 'lucide-react';
import {downloadCsv} from './downloadCsv';
import {useEffect,useState} from 'react';
import {ResponsiveContainer,LineChart,Line,XAxis,YAxis,Tooltip,Legend,CartesianGrid} from 'recharts';
type HistoryPoint = {
 collected_at: string;
 source_time: string | null;
 status: string;
 buses: number | null;
 load_reporting_buses: number;
 mean_passengers: number | null;
};
type HistoryResponse = {items: HistoryPoint[]; samples: number; usable_samples: number; policy: string};
export default function LiveHistory({route}:{route:string}){
 const [hours,setHours]=useState(24);
 const [data,setData]=useState<HistoryResponse|null>(null);
 const [error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  setData(null);setError('');
  async function load(){
   try{
    const response=await fetch('/api/live/routes/'+encodeURIComponent(route)+'/history?hours='+hours,{signal:controller.signal});
    if(!response.ok)throw Error('History could not be loaded.');
    const value=await response.json();
    if(!controller.signal.aborted){setData(value);setError('');}
   }catch(e){if(!controller.signal.aborted)setError(String(e));}
  }
  void load();const timer=setInterval(load,60000);
  return()=>{controller.abort();clearInterval(timer)};
 },[route,hours]);
 const latestUsable=data?.items.slice().reverse().find(point=>point.buses!==null);
 const clockFlags=data?.items.filter(point=>point.status==='clock_skew').length??0;
 const reportingGaps=data?.items.filter((point,index,items)=>index>0 &&
  Date.parse(point.collected_at)-Date.parse(items[index-1].collected_at)>15*60*1000).length??0;
 const chartPoints = (data?.items ?? []).flatMap((point, index, items) => {
  const time = Date.parse(point.collected_at);
  const previous = items[index - 1];
  const previousTime = previous ? Date.parse(previous.collected_at) : time;
  const observation = {...point, time, load_reporting_buses: point.buses === null ? null : point.load_reporting_buses};
  return time - previousTime > 15 * 60 * 1000
   ? [{time: (time + previousTime) / 2, buses: null, load_reporting_buses: null, mean_passengers: null}, observation]
   : [observation];
 });
 const formatTime = (value: number, full = false) =>
  new Date(value).toLocaleString([], {
   timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit',
   ...(full || hours > 24 ? {month: 'short', day: 'numeric'} : {}),
  });
 return <section><h3>Recorded live history</h3>
 <label>History period<select value={hours} onChange={e=>setHours(Number(e.target.value))}><option value={1}>Last hour</option><option value={24}>Last 24 hours</option><option value={168}>Last 7 days</option></select></label>
 {!data&&!error&&<p role="status">Loading recorded reports...</p>}
 {error&&<p role="alert">{error}</p>}
 {data&&<><p>RouteRanker polls MTA Bus Time and saves dated vehicle reports in the backend PostgreSQL database. These snapshots show positions and optional estimated loads. The boarding forecast uses published ridership from the separate MTA hourly ridership API.</p><p>{data.usable_samples} usable reports / {data.samples} collected reports</p>
 <p>Latest usable report in this period: {latestUsable?formatTime(Date.parse(latestUsable.collected_at),true):'Unavailable'} ? {clockFlags} clock discrepancy flags ? {reportingGaps} gaps over 15 minutes</p>
 <p>{data.items.filter(point=>point.mean_passengers!==null).length} reports include passenger estimates</p>
 {data.samples>0&&<button type="button" onClick={()=>downloadCsv(
  'live-history-'+route+'-'+hours+'h.csv',
  [['route','collected_at','source_time','status','reported_buses','buses_with_passenger_estimates','mean_estimated_passengers'],
   ...data.items.map(point=>[route,point.collected_at,point.source_time,point.status,point.buses,point.load_reporting_buses,point.mean_passengers])]
 )}><Download size={16} aria-hidden="true"/>Download history CSV</button>}
 {data.items.length?<><ResponsiveContainer width="100%" height={220}><LineChart data={chartPoints}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="time" type="number" domain={['dataMin','dataMax']} tickFormatter={v=>formatTime(v)}/><YAxis allowDecimals={false}/><Tooltip labelFormatter={v=>formatTime(Number(v),true)}/><Legend/><Line dataKey="buses" name="Reported buses" stroke="#087f8c" connectNulls={false}/><Line dataKey="load_reporting_buses" name="Buses supplying passenger estimates" stroke="#7c3aed" connectNulls={false}/></LineChart></ResponsiveContainer>
 <ResponsiveContainer width="100%" height={180}><LineChart data={chartPoints}><XAxis dataKey="time" type="number" domain={['dataMin','dataMax']} tickFormatter={v=>formatTime(v)}/><YAxis/><Tooltip labelFormatter={v=>formatTime(Number(v),true)}/><Legend/><Line dataKey="mean_passengers" name="Mean estimated passengers per reporting bus" stroke="#7c3aed" connectNulls={false}/></LineChart></ResponsiveContainer></>:<p>No reports were stored for this route in the selected period.</p>}
 {data.samples>0&&<details>
  <summary>Recent reports ({Math.min(25,data.samples)} of {data.samples})</summary>
  <p className="caption">Newest first, New York time. Download the CSV for every report in this period.</p>
  <div className="scroll"><table aria-label="Recent live reports">
   <thead><tr><th scope="col">Collected</th><th scope="col">MTA report time</th><th scope="col">Status</th><th scope="col">Buses</th><th scope="col">Passenger estimates</th></tr></thead>
   <tbody>{data.items.slice(-25).reverse().map((point,index)=><tr key={point.collected_at+index}>
    <td>{formatTime(Date.parse(point.collected_at),true)}</td>
    <td>{point.source_time?formatTime(Date.parse(point.source_time),true):'Unavailable'}</td>
    <td>{point.status.replaceAll('_',' ')}</td>
    <td>{point.buses??'Unavailable'}</td>
    <td>{point.buses===null?'Unavailable':point.load_reporting_buses+' of '+point.buses}</td>
   </tr>)}</tbody>
  </table></div>
 </details>}
 <details><summary>Collection and coverage</summary><p>{data.policy}</p><p>Chart times show when reports were collected in New York time. Lines break when more than 15 minutes pass between reports. Records retain source timestamps and vehicle observations. Passenger estimates describe reporting buses at a moment in time. Longer histories support later forecast evaluation.</p></details></>}
 </section>
}
