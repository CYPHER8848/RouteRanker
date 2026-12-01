import {Maximize2,MapPin} from 'lucide-react';
import {MapSkeleton} from './RouteSkeleton';
import {loadColor,loadRatio} from './vehicleLoad';
import {useEffect,useMemo,useState,useRef} from 'react';
import {MapContainer,TileLayer,Polyline,Marker,Tooltip,Popup,useMap} from 'react-leaflet';
import type {Vehicle} from './LiveService';
import {divIcon,type Marker as LeafletMarker,type LatLngTuple} from 'leaflet';
import 'leaflet/dist/leaflet.css';
const emptyVehicles:Vehicle[]=[];
type Geometry={route:string;geometry_version:string|null;paths:{shape_id:string;coordinates:number[][]}[];reason?:string};
function Fit({paths}:{paths:LatLngTuple[][]}){const map=useMap();useEffect(()=>{const points=paths.flat();if(points.length)map.fitBounds(points,{padding:[35,35],maxZoom:14})},[paths,map]);return null}
function ResizeMap(){
 const map=useMap();
 useEffect(()=>{
  const observer=new ResizeObserver(()=>map.invalidateSize({pan:false}));
  observer.observe(map.getContainer());
  return ()=>observer.disconnect();
 },[map]);
 return null;
}
function FitControl({paths}:{paths:LatLngTuple[][]}){
 const map=useMap();
 return <button type="button" className="fit-route-map" disabled={!paths.length} onClick={()=>map.fitBounds(paths.flat(),{padding:[35,35],maxZoom:14})}><Maximize2 size={15} aria-hidden="true"/>Fit selected routes</button>;
}
function busIcon(outline:string,fill:string,index:number,dimmed:boolean){
 return divIcon({
  className:'live-bus-marker'+(dimmed?' live-bus-marker-muted':''),
  iconSize:[36,30], iconAnchor:[18,15], popupAnchor:[0,-15],
  html:'<span class="map-bus-body" style="--bus-outline:'+outline+';--bus-fill:'+fill+'"><i></i></span><b>'+index+'</b>',
 });
}
export default function NetworkMap({route,peer,context,onSelect,vehicles=emptyVehicles,peerVehicles=emptyVehicles,workspace=false,selectedBus,onBusSelect,routeLabels,showDestinationIndex=true}:{route:string;peer?:string;context:string;onSelect:(r:string)=>void;workspace?:boolean;vehicles?:Vehicle[];peerVehicles?:Vehicle[];selectedBus?:string;routeLabels?:Record<string,string>;onBusSelect?:(id:string)=>void;showDestinationIndex?:boolean}){
 const markerRefs=useRef(new Map<string,LeafletMarker>());
 const [loadedKey,setLoadedKey]=useState('');
 const requestKey=JSON.stringify([route,peer,context]);
 const [items,setItems]=useState<Geometry[]>([]),[error,setError]=useState(''),[tiles,setTiles]=useState(true);
 useEffect(()=>{let active=true;setItems([]);setError('');Promise.allSettled([route,...(peer&&peer!==route?[peer]:[])].map(async r=>{const response=await fetch('/api/routes/'+encodeURIComponent(r)+'/geometry?x=1'+context);if(!response.ok)throw Error('Route geometry could not be loaded');return await response.json()})).then(results=>{
  if(!active)return;
  setLoadedKey(requestKey);
  setItems(results.flatMap(result=>result.status==='fulfilled'?[result.value]:[]));
  if(results.some(result=>result.status==='rejected'))setError('Some route geometry could not be loaded.');
 });return()=>{active=false}},[route,peer,context]);
 const all=useMemo(()=>items.flatMap(g=>g.paths.map(p=>p.coordinates.map(c=>[c[1],c[0]] as LatLngTuple))),[items]);
 useEffect(()=>{if(selectedBus){const marker=markerRefs.current.get(selectedBus);marker?.openPopup();marker?.getElement()?.scrollIntoView({block:'nearest'});}},[selectedBus]);
 const [destination,setDestination]=useState('');
 useEffect(()=>setDestination(''),[route,peer]);
 const buses = [
  ...vehicles.map(bus=>({...bus,mapRoute:route,mapColor:'#6d28d9'})),
  ...peerVehicles.map(bus=>({...bus,mapRoute:peer,mapColor:'#e9973e'})),
 ].sort((a,b)=>String(a.mapRoute).localeCompare(String(b.mapRoute))||a.vehicle_id.localeCompare(b.vehicle_id));
 const [showTrails,setShowTrails]=useState(true);
 const [tracks,setTracks]=useState<Record<string,{time:number;current:LatLngTuple;previous?:LatLngTuple}>>({});
 useEffect(()=>{
  setTracks(old=>{
   const next:typeof old={};
   for(const vehicle of [...vehicles,...peerVehicles]){
    const id=vehicle.vehicle_id;
    const time=Date.parse(vehicle.recorded_at);
    const current:LatLngTuple=[vehicle.latitude,vehicle.longitude];
    const last=old[id];
    if(last && time<=last.time){next[id]=last;continue;}
    const moved=last && (last.current[0]!==current[0]||last.current[1]!==current[1]);
    next[id]={time,current,previous:moved && time-last.time<=120_000 ? last.current : undefined};
   }
   return next;
  });
 },[vehicles,peerVehicles]);
 const groups = new Map<string,number[]>();
 buses.forEach((bus,index)=>{
  const name=(bus.mapRoute??route)+' / '+(bus.destination||'Destination unavailable');
  groups.set(name,[...(groups.get(name)??[]),index+1]);
 });
 const activeGroup=showDestinationIndex ? groups.get(destination) : undefined;
 if(loadedKey!==requestKey)return <MapSkeleton workspace={workspace}/>;
 return <section className="map-panel"><div className="section-heading"><div><h2>{workspace?"Route map":"Network context"}</h2></div><label className="toggle"><input type="checkbox" checked={tiles} onChange={e=>setTiles(e.target.checked)}/>Street basemap</label>{buses.length>0&&<label className="toggle"><input type="checkbox" checked={showTrails} onChange={e=>setShowTrails(e.target.checked)}/>Recent movement</label>}</div><MapContainer center={[40.77,-73.97]} zoom={12} style={{height:workspace?"var(--workspace-map-height, 300px)":420,width:'100%'}} scrollWheelZoom={false}>{tiles&&<TileLayer attribution='&copy; OpenStreetMap contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"/>}<ResizeMap/><Fit paths={all}/><FitControl paths={all}/>{items.flatMap(g=>g.paths.map(p=><Polyline key={g.route+p.shape_id} positions={p.coordinates.map(c=>[c[1],c[0]] as LatLngTuple)} pathOptions={{color:g.route===route?'#087f8c':'#e9973e',weight:g.route===route?6:4,opacity:.85}} eventHandlers={{click:()=>onSelect(g.route)}}><Tooltip sticky>{g.route} · {g.geometry_version}{routeLabels?.[g.route]&&<><br/>{routeLabels[g.route]}</>}</Tooltip></Polyline>))}{showTrails&&buses.map((bus,index)=>{
   const track=tracks[bus.vehicle_id];
   if(!track?.previous || (activeGroup&&!activeGroup.includes(index+1)))return null;
   return <Polyline key={'trail-'+bus.vehicle_id} positions={[track.previous,track.current]}
    pathOptions={{color:bus.mapColor,weight:3,dashArray:'4 6'}}>
    <Tooltip>Bus {index+1}: last two reported positions</Tooltip>
   </Polyline>;
  })}{buses.map((bus,index)=><Marker ref={marker=>{if(marker)markerRefs.current.set(bus.vehicle_id,marker);else markerRefs.current.delete(bus.vehicle_id);}}
 eventHandlers={{click:()=>{if(bus.mapRoute===route)onBusSelect?.(bus.vehicle_id)}}}
 key={bus.mapRoute+bus.vehicle_id} position={[bus.latitude,bus.longitude]}
 title={'Bus '+(index+1)+' / '+(bus.destination||'Destination unavailable')}
 icon={busIcon(bus.mapColor,loadColor(bus),index+1,!!activeGroup&&!activeGroup.includes(index+1))}><Tooltip sticky>Bus {index+1} / {bus.vehicle_id}{bus.destination?' to '+bus.destination:''}<br/>{new Date(bus.recorded_at).toLocaleTimeString(undefined,{timeZone:'America/New_York'})} New York time</Tooltip><Popup><strong>{bus.mapRoute} / Bus {bus.vehicle_id}</strong><p>{bus.destination || 'Destination unavailable'}</p><p>Next stop ? {bus.next_stop || 'Unavailable'}</p><p>Estimated passengers ? {bus.estimated_passengers ?? 'Unavailable'} / capacity {bus.estimated_capacity ?? 'Unavailable'}</p><p>Estimated capacity used: {loadRatio(bus)===null?'Unavailable':Math.round(loadRatio(bus)!*100)+'%'}</p><p>Expected arrival ? {bus.expected_arrival ? new Date(bus.expected_arrival).toLocaleTimeString(undefined,{timeZone:'America/New_York'}) : 'Unavailable'}</p><p>{bus.latitude.toFixed(5)}, {bus.longitude.toFixed(5)}</p></Popup></Marker>)}</MapContainer>{buses.length>0&&showTrails&&<p className="caption">Dashed lines connect recent reported positions. Vehicle reports are checked about every 10 seconds.</p>}<div className="legend"><span className="dot"/>{route}{peer&&peer!==route&&<><span className="dot orange"/>{peer}</>}</div>{showDestinationIndex&&groups.size>0&&<div className="map-destination-index">
 <h3><MapPin size={16} aria-hidden="true" style={{verticalAlign:'middle',marginRight:6}}/>Destination index</h3>
 <p className="caption">Select a destination to highlight its numbered buses.</p>
 <div role="group" aria-label="Map destinations">
  <button type="button" aria-pressed={!activeGroup} onClick={()=>setDestination('')}>All buses</button>
  {[...groups].map(([name,indices])=><button type="button" key={name} aria-pressed={destination===name} onClick={()=>setDestination(name)}>
   {name} <small>{indices.length} {indices.length===1?'bus':'buses'}</small>
  </button>)}
 </div>
 {activeGroup&&<div role="group" aria-label="Buses for selected destination">{activeGroup.map(index=><button type="button" key={index}
  onClick={()=>markerRefs.current.get(buses[index-1].vehicle_id)?.openPopup()}>Bus {index}</button>)}</div>}
 </div>}
{(vehicles.length>0||peerVehicles.length>0)&&<p className="caption">Bus outlines identify routes: purple for the selected route and orange for the comparison. Fill shows estimated load: teal below 80%, amber from 80% to below 100%, red at or above reported capacity, and gray when unavailable.</p>}{error&&<p role="alert">{error}</p>}{items.map(g=><p className="caption" key={g.route}>{g.route}: {g.paths.length?`${g.paths.length} shape variants · ${g.geometry_version}`:g.reason||'Geometry unavailable'}</p>)}<p className="caption">Route lines represent the labeled schedule snapshot. Street tiles require internet; route lines remain available without them.</p></section>
}
