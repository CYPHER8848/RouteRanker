import {useEffect,useState} from 'react';
import {CircleMarker,MapContainer,Polyline,Popup,TileLayer,useMap} from 'react-leaflet';
import type {LatLngTuple} from 'leaflet';
import {Download,Route} from 'lucide-react';
import {downloadCsv} from './downloadCsv';
import './routeDesign.css';
import 'leaflet/dist/leaflet.css';

type Stop={index:number;stop_id:string;name:string;lat:number;lon:number;peer_routes:string[]; nearby_connections?: {name:string;distance_m:number;routes:string[]}[]};
type Pattern={id:string;direction:string;stops:Stop[];path:LatLngTuple[];scheduled_trips:number;median_runtime_min:number;distance_km:number|null};
type Source={snapshot:string;sha256:string;source_url:string;recorded_route_boardings:number|null;patterns:Pattern[]};
type Totals={departures:number;running_hours:number;running_cost_usd:number;service_km:number|null;kg_co2e:number|null};
type StudyInputs={mode:string;proposed_trips:number;retained:number[];savings_per_skip_min:number;running_cost_usd_per_hour:number;kg_co2e_per_km:number|null};
type Study={id:string;route:string;service_date:string;payload:{pattern:Pattern;inputs:StudyInputs;source:Omit<Source,'patterns'>;
  comparison:{baseline:Totals;proposal:Totals;express_runtime_min:number;skipped:Stop[];connections_at_retained_stops:string[];connections_at_skipped_stops_only:string[];local_trips_retained:number}}};

async function request(path:string,signal:AbortSignal,body?:Record<string,unknown>){
 const response=await fetch('/api/pilot/'+path,{signal,...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 const payload=await response.json();
 if(!response.ok)throw Error(typeof payload.detail==='string'?payload.detail:'Check the date, pattern and numeric assumptions.');
 return payload;
}

function FitPattern({pattern}:{pattern:Pattern}){
 const map=useMap();
 useEffect(()=>{
  const points=pattern.path.length?pattern.path:pattern.stops.map(stop=>[stop.lat,stop.lon] as LatLngTuple);
  if(points.length)map.fitBounds(points,{padding:[22,22],maxZoom:15});
 },[map,pattern]);
 return null;
}

function PatternMap({pattern,retained,onToggle}:{pattern:Pattern;retained:number[];onToggle?:(index:number)=>void}){
 return <div aria-label="Route and proposed stop map">
  <MapContainer center={[40.77,-73.97]} zoom={12} scrollWheelZoom={false} style={{height:330}}>
   <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"/>
   <FitPattern pattern={pattern}/>
   <Polyline positions={pattern.path} pathOptions={{color:'#155e63',weight:4}}/>
   {pattern.stops.map(stop=>{
    const keep=retained.includes(stop.index);
    return <CircleMarker key={stop.index} center={[stop.lat,stop.lon]} radius={keep?6:4}
      pathOptions={{color:keep?'#155e63':'#a6531b',fillColor:keep?'#087f8c':'#fff4df',fillOpacity:1}}>
      <Popup><strong>{stop.name}</strong><p>{keep?'Express stop retained':'Express skips this stop'}</p>
       <p>Other study bus routes at this stop: {stop.peer_routes.join(', ')||'None in this snapshot'}</p>
       {!!stop.nearby_connections?.length&&<details><summary>Nearby connections</summary>
        <ul>{stop.nearby_connections.map((item,index)=><li key={index}>{item.name} ? {item.distance_m} m ? {item.routes.join(', ')}</li>)}</ul>
        <p>Distances are straight-line estimates. Check walking access and connections before changing stops.</p>
       </details>}
       {onToggle&&stop.index>0&&stop.index<pattern.stops.length-1&&<button type="button"
         onClick={()=>onToggle(stop.index)}>{keep?'Skip on express':'Keep on express'}</button>}</Popup>
    </CircleMarker>;
   })}
  </MapContainer>
  <p className="caption">Teal markers show retained stops. Amber markers show stops the express would skip. The proposal follows the baseline path.</p>
 </div>;
}

const measures: [keyof Totals,string][]=[
 ['departures','Departures in this direction'],['running_hours','Scheduled running hours'],
 ['running_cost_usd','Estimated running cost (USD)'],['service_km','In-service vehicle-km'],['kg_co2e','Estimated in-service CO₂e (kg)'],
];
const format=(value:number|null)=>value==null?'Unavailable':value.toLocaleString(undefined,{maximumFractionDigits:2});

export default function RouteDesign({route, serviceDate}:{route:string; serviceDate?:string}){
 const [localDay,setDay]=useState('2026-09-15');
 const day=serviceDate??localDay;
 const [source,setSource]=useState<Source|null>(null);
 const [patternId,setPatternId]=useState('');
 const [retained,setRetained]=useState<number[]>([]);
 const [mode,setMode]=useState('overlay');
 const [trips,setTrips]=useState('8');
 const [savings,setSavings]=useState('0.5');
 const [cost,setCost]=useState('110');
 const [emissions,setEmissions]=useState('');
 const [saved,setSaved]=useState<Study[]>([]);
 const [selected,select]=useState<Study|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [controller]=useState(()=>new AbortController());
 useEffect(()=>{
  request('route-designs?route='+encodeURIComponent(route),controller.signal)
    .then(value=>{if(!controller.signal.aborted)setSaved(value.items)})
    .catch(e=>{if(!controller.signal.aborted)setError(e.message)});
  return ()=>controller.abort();
 },[route,controller]);
 const pattern=source?.patterns.find(row=>row.id===patternId);
 function choose(next:Pattern){
  setPatternId(next.id);setRetained(next.stops.map(stop=>stop.index));select(null);
 }
 async function load(){
  setBusy(true);setError('');setSource(null);select(null);
  try{
   const result:Source=await request('route-design?'+new URLSearchParams({route,service_date:day}),controller.signal);
   setSource(result);
   if(result.patterns.length)choose(result.patterns[0]);
  }catch(e){if(!controller.signal.aborted)setError((e as Error).message)}
  finally{if(!controller.signal.aborted)setBusy(false)}
 }
 async function save(event:React.FormEvent){
  event.preventDefault();
  if(!pattern||busy)return;
  setBusy(true);setError('');
  try{
   const proposal:Study=await request('route-design',controller.signal,{
    route,service_date:day,pattern_id:pattern.id,retained,mode,proposed_trips:Number(trips),
    savings_per_skip_min:Number(savings),running_cost_usd_per_hour:Number(cost),
    kg_co2e_per_km:emissions.trim()?Number(emissions):null,
   });
   select(proposal);setSaved(previous=>[proposal,...previous].slice(0,10));
  }catch(e){if(!controller.signal.aborted)setError((e as Error).message)}
  finally{if(!controller.signal.aborted)setBusy(false)}
 }
 const comparison=selected?.payload.comparison;
 const assumptions=selected?.payload.inputs;
 return <div className="route-design">
  <h2><Route size={20} aria-hidden="true"/> Express route study · {route}</h2>
  <p>Compare a scheduled direction and stop pattern with a limited-stop proposal. Keep the local pattern and add express trips, or test replacing that pattern.</p>
  <div className="filters">{serviceDate===undefined&&<label>Baseline service date<input type="date" value={day} disabled={busy}
   onChange={e=>{setDay(e.target.value);setSource(null);select(null)}}/></label>}
   <button type="button" onClick={()=>void load()} disabled={busy||!day}>Load scheduled patterns</button>
  </div>
  {busy&&<p role="status">Processing schedule evidence...</p>}
  {error&&<p role="alert">{error}</p>}
  {source&&!source.patterns.length&&<p>No active scheduled patterns for this route and date in {source.snapshot}.</p>}
  {pattern&&<>
   <label>Direction and stop pattern<select value={pattern.id} disabled={busy} onChange={e=>{
    const next=source?.patterns.find(row=>row.id===e.target.value); if(next)choose(next);
   }}>{source?.patterns.map(row=><option value={row.id} key={row.id}>Direction {row.direction} · {row.stops.length} stops · {row.scheduled_trips} trips · {row.id.slice(0,6)}</option>)}</select></label>
   <p className="caption">Baseline {source?.snapshot} · {format(pattern.median_runtime_min)} min median running time · {format(pattern.distance_km)} km along the GTFS shape.</p>
   <div className="design-map-grid"><PatternMap pattern={pattern} retained={retained} onToggle={busy?undefined:index=>setRetained(previous=>previous.includes(index)?previous.filter(value=>value!==index):[...previous,index])}/>
    <div>
     <h3>Stops served by express</h3>
     <div className="actions"><button type="button" disabled={busy} onClick={()=>setRetained(pattern.stops.map(stop=>stop.index))}>Keep all stops</button>
      <button type="button" disabled={busy} onClick={()=>setRetained(pattern.stops.filter(stop=>stop.index===0||stop.index===pattern.stops.length-1||stop.peer_routes.length>0).map(stop=>stop.index))}>Keep terminals and shared stops</button></div>
     <div className="design-stops">{pattern.stops.map(stop=><label key={stop.index}>
      <input type="checkbox" checked={retained.includes(stop.index)} disabled={busy||stop.index===0||stop.index===pattern.stops.length-1}
       onChange={e=>setRetained(e.target.checked?[...retained,stop.index]:retained.filter(index=>index!==stop.index))}/>
      <span>{stop.index+1}. {stop.name}<small>{stop.peer_routes.join(', ')||'No shared study route'}</small></span>
     </label>)}</div>
    </div>
   </div>
   <form onSubmit={save}>
    <div className="filters">
     <label>Proposal type<select value={mode} onChange={e=>setMode(e.target.value)}><option value="overlay">Add express over local service</option><option value="replacement">Replace this local pattern</option></select></label>
     <label>Express departures<input required type="number" min="1" max="1000" value={trips} onChange={e=>setTrips(e.target.value)}/></label>
     <label>Minutes saved per skipped stop<input required type="number" min="0" max="5" step=".05" value={savings} onChange={e=>setSavings(e.target.value)}/></label>
     <label>Running cost per vehicle-hour (USD)<input required type="number" min="0" max="10000" step=".01" value={cost} onChange={e=>setCost(e.target.value)}/></label>
     <label>Emissions factor, optional (kg CO₂e/km)<input type="number" min="0" max="50" step=".01" value={emissions} onChange={e=>setEmissions(e.target.value)}/></label>
    </div>
    <button disabled={busy||retained.length===pattern.stops.length}>Compare and save proposal</button>
   </form>
  </>}
  {saved.length>0&&<label>Saved route designs<select value={selected?.id??''} onChange={e=>select(saved.find(row=>row.id===e.target.value)??null)}>
    <option value="">Select a saved design</option>{saved.map(row=><option key={row.id} value={row.id}>{row.service_date} · {row.payload.inputs.mode} · {row.id.slice(0,8)}</option>)}</select></label>}
  {comparison&&selected&&assumptions&&<section aria-label="Route design comparison">
   <h3>Baseline and proposal · {selected.service_date}</h3>
   <p>{selected.payload.inputs.mode==='overlay'?'Local service retained':'This local pattern is replaced'} · {selected.payload.inputs.proposed_trips} express departures · {comparison.skipped.length} skipped stops · {format(comparison.express_runtime_min)} min assumed express running time.</p>
   <p>Published boardings for the full route on the baseline date: <strong>{format(selected.payload.source.recorded_route_boardings)}</strong>. This daily total covers both directions.</p>
   <p className="caption">Saved assumptions: {format(assumptions.savings_per_skip_min)} min saved per skipped stop, ${format(assumptions.running_cost_usd_per_hour)} per vehicle-hour, {assumptions.kg_co2e_per_km==null?'emissions factor unavailable':`${format(assumptions.kg_co2e_per_km)} kg CO₂e/km`}.</p>
   {(!pattern||selected.service_date!==day||pattern.id!==selected.payload.pattern.id||retained.length!==selected.payload.inputs.retained.length||
     retained.some(index=>!selected.payload.inputs.retained.includes(index)))&&<PatternMap pattern={selected.payload.pattern} retained={selected.payload.inputs.retained}/>}
   <p>Study routes reachable at retained shared stops: {comparison.connections_at_retained_stops.join(', ')||'None'}. Study routes shared only at skipped stops: {comparison.connections_at_skipped_stops_only.join(', ')||'None'}.</p>
   <div className="scroll"><table><thead><tr><th>Measure</th><th>Baseline</th><th>Proposal</th><th>Change</th></tr></thead>
   <tbody>{measures.map(([key,label])=>{
    const before=comparison.baseline[key], after=comparison.proposal[key];
    return <tr key={key}><th scope="row">{label}</th><td>{format(before)}</td><td>{format(after)}</td><td>{format(before==null||after==null?null:after-before)}</td></tr>;
   })}</tbody></table></div>
   <details><summary>Skipped stops and connection context</summary><ul>{comparison.skipped.map(stop=><li key={stop.index}>{stop.name} · {stop.peer_routes.join(', ')||'No other study route at this stop'}</li>)}</ul></details>
   <p className="caption">Connection counts use same-stop IDs in this schedule, without testing transfer times or walking access. Running cost covers in-service time. The CO₂e estimate uses a supplied per-km factor and excludes idling and depot trips. Demand and mode shift require passenger journey evidence.</p>
   <a href={selected.payload.source.source_url} target="_blank" rel="noreferrer">Archived GTFS · {selected.payload.source.snapshot}</a>
   <p><button type="button" onClick={()=>downloadCsv('route-design-'+selected.id+'.csv',[
    ['id','route','service_date','snapshot','archive_sha256','direction','pattern_id','proposal_type','express_trips','retained_stop_visits','minutes_saved_per_skip','usd_per_vehicle_hour','kg_co2e_per_km','measure','baseline','proposal'],
    ...measures.map(([key,label])=>[selected.id,selected.route,selected.service_date,selected.payload.source.snapshot,
      selected.payload.source.sha256,selected.payload.pattern.direction,selected.payload.pattern.id,assumptions.mode,
      assumptions.proposed_trips,assumptions.retained.map(index=>`${index+1}:${selected.payload.pattern.stops[index].stop_id}`).join(' | '),
      assumptions.savings_per_skip_min,assumptions.running_cost_usd_per_hour,assumptions.kg_co2e_per_km,label,comparison.baseline[key],comparison.proposal[key]]),
   ])}><Download size={16} aria-hidden="true"/> Export comparison</button></p>
  </section>}
 </div>;
}
