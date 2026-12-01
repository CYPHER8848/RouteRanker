import {loadRatio} from './vehicleLoad';
import {useEffect, useState} from 'react';
import {BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid} from 'recharts';
import type {Vehicle} from './LiveService';
type Snapshot = {route:string; status:string; message:string; feed_timestamp:string|null; vehicles:Vehicle[]};
export default function LiveComparison({route, primary, routes,onComparison,peer,setPeer}:{route:string;primary:Snapshot|null;routes:string[];peer:string;setPeer:(peer:string)=>void;onComparison:(route:string,vehicles:Vehicle[])=>void}) {
  const [snapshot, setSnapshot] = useState<Snapshot|null>(null);
  useEffect(() => {
    setSnapshot(null);
    if (!peer || peer === route) return;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const response = await fetch('/api/live/routes/'+encodeURIComponent(peer)+'/vehicles', {
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]), cache:'no-store',
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!controller.signal.aborted) setSnapshot(data);
      } catch {
        if (!controller.signal.aborted) setSnapshot({route:peer,status:'unavailable',message:'Comparison feed unavailable. Retrying automatically.',feed_timestamp:null,vehicles:[]});
      } finally {pending=false;}
    }
    void refresh();
    const timer = window.setInterval(refresh,30000);
    document.addEventListener('visibilitychange',refresh);
    return () => {controller.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[route,peer]);
  useEffect(()=>{
    onComparison(peer,snapshot?.route===peer&&['available','clock_skew'].includes(snapshot.status)?snapshot.vehicles:[]);
    return ()=>onComparison('',[]);
  },[peer,snapshot,onComparison]);
  const summaries = [primary,snapshot?.route===peer?snapshot:null].filter((s):s is Snapshot => !!s).map(s => {
    const valid=['available','clock_skew','empty'].includes(s.status);
    const measured=s.vehicles.filter(v=>v.estimated_passengers!=null);
    return {...s, buses:valid?s.vehicles.length:null, coverage:measured.length,
      mean:valid&&measured.length?measured.reduce((sum,v)=>sum+v.estimated_passengers!,0)/measured.length:null};
  });
  const loadRanking = summaries.flatMap(report => {
    if (report.buses === null) return [];
    const ratios = report.vehicles.map(loadRatio).filter((ratio): ratio is number => ratio !== null);
    if (!ratios.length) return [];
    const atCapacity = ratios.filter(ratio => ratio >= 1).length;
    return [{route:report.route, total:report.buses, measured:ratios.length, atCapacity, share:atCapacity/ratios.length}];
  }).sort((a,b)=>b.share-a.share || a.route.localeCompare(b.route));
  return <section><h2>Compare live routes</h2>
    <label>Compare live with<select value={peer===route?'':peer} onChange={e=>setPeer(e.target.value)}>
      <option value="">Choose a second route</option>{routes.filter(r=>r!==route).map(r=><option key={r}>{r}</option>)}
    </select></label>
    {peer && peer!==route && <>
      <h3>Live capacity review ranking</h3>
      <p className="caption">Ranks the selected routes by the share of buses estimated at or above reported capacity. Only buses with both estimates and capacity count. A small sample may give an unstable rank.</p>
      {loadRanking.length ? <div className="scroll"><table aria-label="Live capacity review ranking">
        <thead><tr><th scope="col">Rank</th><th scope="col">Route</th><th scope="col">At or above capacity</th><th scope="col">Bus coverage</th></tr></thead>
        <tbody>{loadRanking.map(item=><tr key={item.route}>
          <td>{loadRanking.findIndex(row=>row.share===item.share)+1}</td><th scope="row">{item.route}</th>
          <td>{(item.share*100).toFixed(0)}% ({item.atCapacity} of {item.measured})</td>
          <td>{item.measured} of {item.total} reported</td>
        </tr>)}</tbody>
      </table></div> : <p>No eligible load reports for the selected routes yet.</p>}
      <div className="scroll"><table aria-label="Live route comparison">
        <thead><tr><th scope="col">Measure</th>{[route,peer].map(id=><th scope="col" key={id}>{id}</th>)}</tr></thead>
        <tbody>{([
          ['Feed status', (s: typeof summaries[number])=>s.message],
          ['MTA report time (New York)', (s: typeof summaries[number])=>s.feed_timestamp?new Date(s.feed_timestamp).toLocaleString(undefined,{timeZone:'America/New_York'}):null],
          ['Reported buses', (s: typeof summaries[number])=>s.buses],
          ['Reporting a next stop', (s: typeof summaries[number])=>s.buses===null?null:s.vehicles.filter(v=>v.next_stop).length],
          ['Reporting an arrival estimate', (s: typeof summaries[number])=>s.buses===null?null:s.vehicles.filter(v=>v.expected_arrival).length],
          ['Passenger estimate coverage', (s: typeof summaries[number])=>s.buses? s.coverage+'/'+s.buses+' buses':null],
          ['Mean estimated passengers per reporting bus', (s: typeof summaries[number])=>s.mean?.toFixed(1)],
        ] as const).map(([label, value])=>{
          return <tr key={String(label)}><th scope="row">{String(label)}</th>{[route,peer].map(id=>{
            const report=summaries.find(s=>s.route===id);
            return <td key={id}>{report?value(report)??'Unavailable':'Loading...'}</td>;
          })}</tr>;
        })}</tbody>
      </table></div>
      {summaries.filter(s=>s.vehicles.length&&s.buses!==null).map(s=><details key={s.route}>
        <summary>{s.route} destinations and buses</summary>
        <ul>{Array.from(new Set(s.vehicles.map(v=>v.destination||'Destination unavailable'))).map(destination=><li key={destination}>{destination} ({s.vehicles.filter(v=>(v.destination||'Destination unavailable')===destination).length} buses)</li>)}</ul>
      </details>)}
      {summaries.length===2&&summaries.some(s=>s.buses!==null)&&<>
        <h3>Reported buses</h3><ResponsiveContainer width="100%" height={160}><BarChart data={summaries}><CartesianGrid vertical={false}/><XAxis dataKey="route"/><YAxis allowDecimals={false}/><Tooltip/><Bar dataKey="buses" name="Reported buses" fill="#155e63"/></BarChart></ResponsiveContainer>
        <h3>Mean estimated passengers per reporting bus</h3><ResponsiveContainer width="100%" height={160}><BarChart data={summaries}><CartesianGrid vertical={false}/><XAxis dataKey="route"/><YAxis/><Tooltip/><Bar dataKey="mean" name="Mean estimated passengers" fill="#6d28d9"/></BarChart></ResponsiveContainer>
        <p className="caption">Passenger means use buses with supplied estimates. Coverage and report times can differ between routes. Missing values appear as gaps.</p>
      </>}
    </>}
  </section>;
}
