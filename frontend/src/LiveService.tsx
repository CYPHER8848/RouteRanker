import {Bell,BusFront,Clock3,GitCompareArrows,History,MapPin,Users} from 'lucide-react';
import {ProspectiveForecasts} from './PilotWorkspace';
import LiveHistory from './LiveHistory';
import LiveComparison from './LiveComparison';
import {loadColor, loadRatio} from './vehicleLoad';
import {useEffect, useMemo, useState} from 'react';
import {BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine} from 'recharts';

export type Vehicle = {
  vehicle_id: string;
  latitude: number;
  longitude: number;
  recorded_at: string;
  destination: string | null;
  origin?: string | null;
  next_stop?: string | null;
  expected_arrival?: string | null;
  arrival_minutes_from_report?: number | null;
  estimated_passengers?: number | null;
  estimated_capacity?: number | null;
  occupancy?: string | null;
};
type Alert = {id: string; title: string; description: string; kind: string};
type Feed = {
  status: string;
  message: string;
  feed_timestamp: string | null;
  vehicles?: Vehicle[];
  alerts?: Alert[];
};
const nyTime = new Intl.DateTimeFormat(undefined, {
  timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short',
});
const noVehicles: Vehicle[] = [];
const percent = new Intl.NumberFormat(undefined, {style: 'percent', maximumFractionDigits: 1});
type RecordedLoad = {source_time: string; vehicles: Vehicle[]};

function reportedDestination(bus: Vehicle) {
  const name = bus.destination?.trim().replace(/\s+/g, ' ');
  return name ? {key: `destination:${name.toLowerCase()}`, label: `Towards ${name}`} :
    {key: 'unreported', label: 'Destination unreported'};
}

function capacityRows(buses: Vehicle[]) {
  return buses.flatMap(bus => {
    const ratio = loadRatio(bus);
    return ratio === null ? [] : [{bus: bus.vehicle_id.replace('MTA NYCT_', ''), ratio, color: loadColor(bus)}];
  }).sort((a, b) => b.ratio - a.ratio || a.bus.localeCompare(b.bus));
}

function CapacityChart({rows, label}: {rows: ReturnType<typeof capacityRows>; label: string}) {
  return <div className="live-load-chart" role="region" aria-label={label} tabIndex={0}>
    <ResponsiveContainer width="100%" height={Math.max(150, rows.length * 27 + 32)}>
      <BarChart data={rows} layout="vertical" margin={{left: 5, right: 24}}>
        <CartesianGrid horizontal={false} strokeDasharray="3 3"/>
        <XAxis type="number" domain={[0, (max: number) => Math.max(1, max)]} tickFormatter={value => percent.format(value)}/>
        <YAxis type="category" dataKey="bus" width={65} interval={0}/>
        <ReferenceLine x={1} stroke="#475569" strokeDasharray="4 3"/>
        <Tooltip formatter={value => value == null ? 'Unavailable' : percent.format(Number(value))}/>
        <Bar dataKey="ratio" name="Estimated capacity used" isAnimationActive={false}>
          {rows.map(row => <Cell key={row.bus} fill={row.color}/>)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  </div>;
}

export default function LiveService({route, onVehicles, routes, onComparison, initialPeer, mapBus, onLocateBus}: {
  initialPeer:string; mapBus?:string; onLocateBus:(id:string)=>void;
  onComparison: (route:string,vehicles:Vehicle[])=>void;
  route: string;
  routes: string[];
  onVehicles: (vehicles: Vehicle[]) => void;
}) {
  const [feeds, setFeeds] = useState<Partial<Record<'alerts' | 'vehicles', Feed>>>({});
  const [search,setSearch] = useState('');
  const [panel,setPanel] = useState<'fleet'|'loads'|'compare'|'history'|'alerts'|'forecast'>(initialPeer&&initialPeer!==route?'compare':'fleet');
  const [comparisonRoute,setComparisonRoute]=useState(initialPeer===route?'':initialPeer);
  const [destination, setDestination] = useState<ReturnType<typeof reportedDestination> | null>(null);
  const vehicleFeed = feeds.vehicles;
  const buses = vehicleFeed && ['available', 'clock_skew'].includes(vehicleFeed.status)
    ? vehicleFeed.vehicles ?? noVehicles : noVehicles;
  const destinationGroups = useMemo(() => {
    const groups = new Map<string, {label: string; vehicles: Vehicle[]}>();
    for (const bus of buses) {
      const {key, label} = reportedDestination(bus);
      const group = groups.get(key);
      if (group) group.vehicles.push(bus);
      else groups.set(key, {label, vehicles: [bus]});
    }
    return groups;
  }, [buses]);
  const visibleBuses = destination ? destinationGroups.get(destination.key)?.vehicles ?? noVehicles : buses;
  const loadRows = useMemo(() => capacityRows(visibleBuses), [visibleBuses]);
  const destinationKey = destination?.key ?? '';
  const lookupKey = JSON.stringify([route, destinationKey]);
  const needsRecordedLoad = panel === 'loads' && !!vehicleFeed && !loadRows.length;
  const [recordedLoad, setRecordedLoad] = useState<{key: string; sample: RecordedLoad | null; failed?: boolean} | null>(null);
  useEffect(() => {
    if (!needsRecordedLoad) return;
    const controller = new AbortController();
    const query = destinationKey ? '?' + new URLSearchParams({destination: destinationKey}) : '';
    fetch('/api/live/routes/' + encodeURIComponent(route) + '/latest-loads' + query, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]), cache: 'no-store',
    }).then(response => {
      if (!response.ok) throw new Error('Recorded loads unavailable');
      return response.json();
    }).then(data => {
      if (!controller.signal.aborted) setRecordedLoad({key: lookupKey, sample: data.sample});
    }).catch(() => {
      if (!controller.signal.aborted) setRecordedLoad({key: lookupKey, sample: null, failed: true});
    });
    return () => controller.abort();
  }, [route, destinationKey, lookupKey, needsRecordedLoad]);
  const recorded = recordedLoad?.key === lookupKey ? recordedLoad : null;
  const recordedRows = recorded?.sample ? capacityRows(recorded.sample.vehicles) : [];
  const directionView = panel === 'fleet' || panel === 'loads';
  const mapVehicles = visibleBuses;
  useEffect(() => onVehicles(mapVehicles), [mapVehicles, onVehicles]);
  useEffect(() => () => onVehicles(noVehicles), [onVehicles]);

  useEffect(()=>{
    if(!mapBus)return;
    const bus = buses.find(bus => bus.vehicle_id === mapBus);
    if(!bus)return;
    if(destination && reportedDestination(bus).key !== destination.key) setDestination(null);
    setSearch('');setPanel('fleet');
    const frame=requestAnimationFrame(()=>document.getElementById('bus-card-'+mapBus)?.scrollIntoView({block:'nearest'}));
    return ()=>cancelAnimationFrame(frame);
  },[mapBus]);
  useEffect(() => {
    const controller = new AbortController();
    const pending = new Set<'alerts'|'vehicles'>();
    async function refresh(kind:'alerts'|'vehicles'){
      if(pending.has(kind)||document.hidden)return;
      pending.add(kind);
      try {
        let feed: Feed;
        try {
          const response = await fetch('/api/live/routes/' + encodeURIComponent(route) + '/' + kind, {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
            cache: 'no-store',
          });
          if (!response.ok) throw new Error('Feed unavailable');
          feed = await response.json();
        } catch {
          feed = {status: 'unavailable', message: 'Could not reach the feed. Retrying automatically.', feed_timestamp: null};
        }
        if (controller.signal.aborted) return;
        setFeeds(previous => ({...previous, [kind]: feed}));
      } finally {pending.delete(kind);}
    }
    const refreshVehicles=()=>void refresh('vehicles');
    const refreshAlerts=()=>void refresh('alerts');
    const refreshAll=()=>{refreshVehicles();refreshAlerts();};
    refreshAll();
    const vehicleTimer=window.setInterval(refreshVehicles,10000);
    const alertTimer=window.setInterval(refreshAlerts,30000);
    document.addEventListener('visibilitychange',refreshAll);
    return () => {
      controller.abort();
      window.clearInterval(vehicleTimer);
      window.clearInterval(alertTimer);
      document.removeEventListener('visibilitychange',refreshAll);
    };
  }, [route]);

  const timestamp = (value?: string | null) => value
    ? <p className="caption">MTA report <time dateTime={value}>{nyTime.format(new Date(value))}</time> · New York time</p>
    : null;
  const matching = visibleBuses.filter(bus => [bus.vehicle_id, bus.next_stop, bus.destination]
    .some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const partialLoads = visibleBuses.filter(bus => loadRatio(bus) === null && bus.estimated_passengers != null);
  const statusOnly = visibleBuses.filter(bus => loadRatio(bus) === null && bus.occupancy);
  const atCapacity = loadRows.filter(row => row.ratio >= 1).length;
  const views = [
    ['fleet','Bus positions',BusFront], ['loads','Passenger loads',Users], ['compare','Compare and rank routes',GitCompareArrows],
    ['history','History and trends',History], ['forecast','Boarding forecast',Clock3], ['alerts', feeds.alerts?.alerts?.length
      ? 'Service alerts ('+feeds.alerts.alerts.length+')' : 'Service alerts',Bell],
  ] as const;
  return <section className="live-service-card" aria-label={route+' live service'}>
    <header className="live-workspace-heading"><div><span className="live-eyebrow">Operations / {route}</span><h2>Live service</h2></div>
      <span className="live-feed-state" data-status={vehicleFeed?.status}>{vehicleFeed ? vehicleFeed.status === 'clock_skew' ? 'Report clock differs' : vehicleFeed.status.replaceAll('_', ' ') : 'Connecting'}</span>
    </header>
    <div className="analysis-switch-controls" role="group" aria-label="Live service view">
      {views.map(([key,label,Icon])=><button type="button" key={key} aria-pressed={panel===key}
        onClick={()=>setPanel(key)}><Icon size={16} aria-hidden="true"/>{label}</button>)}
    </div>
    {<div className="live-direction-filter">
      <label htmlFor="live-destination">Towards</label>
      <select id="live-destination" value={destination?.key ?? ''} disabled={!destinationGroups.size && !destination}
        onChange={event => {
          const key = event.target.value;
          const group = destinationGroups.get(key);
          if (!key) setDestination(null);
          else if (group) setDestination({key, label: group.label});
        }}>
        <option value="">All destinations ({buses.length})</option>
        {[...destinationGroups].sort((a, b) => a[1].label.localeCompare(b[1].label)).map(([key, group]) =>
          <option key={key} value={key}>{group.label} ({group.vehicles.length})</option>)}
        {destination && !destinationGroups.has(destination.key) && <option value={destination.key}>{destination.label} (0)</option>}
      </select>
      {timestamp(vehicleFeed?.feed_timestamp)}
    </div>}
    {destinationGroups.size>0&&<div className="live-terminus-list">
      <div className="scroll"><table aria-label="Reported start and end stops">
        <thead><tr><th scope="col">Start</th><th scope="col">End</th><th scope="col">Buses</th></tr></thead>
        <tbody>{[...destinationGroups].filter(([key])=>!destination||key===destination.key).map(([key,group])=>{
          const origins=[...new Set(group.vehicles.map(bus=>bus.origin?.trim()).filter(Boolean))];
          const hasUnknownOrigin=group.vehicles.some(bus=>!bus.origin?.trim());
          return <tr key={key}>
            <td>{origins.join(' / ')||'Unavailable'}{origins.length>0&&hasUnknownOrigin?' / Some unreported':''}</td>
            <td>{group.label.replace(/^Towards /,'')}</td><td>{group.vehicles.length}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <p className="caption">Terminals are based on vehicle reports. Some trips may start or end at different stops.</p>
    </div>}
    {directionView && <dl className="live-summary-grid" aria-label="Current vehicle coverage">
      <div><dt><BusFront size={15} aria-hidden="true"/>Selected buses</dt><dd>{vehicleFeed ? visibleBuses.length : '—'}</dd></div>
      <div><dt><Users size={15} aria-hidden="true"/>Capacity readings</dt><dd>{vehicleFeed ? `${loadRows.length} / ${visibleBuses.length}` : '—'}</dd></div>
      <div><dt><Clock3 size={15} aria-hidden="true"/>At capacity</dt><dd>{loadRows.length ? atCapacity : 'Unavailable'}</dd></div>
    </dl>}
    {panel==='history'&&<LiveHistory route={route}/>}
    {panel==='forecast'&&<ProspectiveForecasts key={route} route={route}/>}
    {panel==='alerts'&&<div aria-labelledby="live-alerts-heading">
      <div className="alert-feed-header">
        <h2 id="live-alerts-heading">{route} service alerts</h2>
        <span className="alert-feed-badge" data-status={feeds.alerts?.status}>
          {feeds.alerts?.status==='empty'?'No active alerts':feeds.alerts?.status==='available'?
            (feeds.alerts.alerts?.length??0)+' active':feeds.alerts?.status.replaceAll('_',' ')??'Checking feed'}
        </span>
      </div>
      <p role="status">{feeds.alerts?.message ?? 'Checking MTA service alerts?'}</p>
      {timestamp(feeds.alerts?.feed_timestamp)}
      <div className="service-alert-list">
        {feeds.alerts?.alerts?.map(alert => <article key={alert.id} className="service-alert-card">
          <div className="service-alert-type"><Bell size={16} aria-hidden="true"/>{alert.kind.replaceAll('_',' ')}</div>
          <h3>{alert.title}</h3>
          {alert.description&&<p>{alert.description}</p>}
        </article>)}
      </div>
      <p className="caption"><a href="https://new.mta.info/alerts" target="_blank" rel="noreferrer">MTA service status</a></p>
    </div>}
    {panel==='fleet'&&<>
      <h2>Reported bus positions</h2>
      <p role="status">{feeds.vehicles?.message ?? 'Checking MTA Bus Time…'}</p>
      {buses.length > 0 && <p>{visibleBuses.length} of {buses.length} reported buses shown on the map.</p>}
    </>}
      {panel==='compare'&&<LiveComparison peer={comparisonRoute} setPeer={setComparisonRoute} onComparison={onComparison} route={route} routes={routes} primary={feeds.vehicles ? {...feeds.vehicles, route, vehicles:feeds.vehicles.vehicles??[]} : null}/>}
      {panel === 'loads' && <>
        <h2>Estimated capacity used</h2>
        <p role="status">{visibleBuses.length > 0
          ? `${loadRows.length} of ${visibleBuses.length} live buses report both passenger count and capacity.${loadRows.length ? ` ${atCapacity} at or above reported capacity.` : ' This report has no live capacity percentages.'}`
          : buses.length ? 'No current reports for this destination.' : vehicleFeed?.message ?? 'Checking MTA Bus Time…'}</p>
        {loadRows.length > 0 && <>
          <p className="caption">Each bar represents one bus at its report time. Amber starts at 80%. Red and the dashed line mark reported capacity.</p>
          <CapacityChart rows={loadRows} label="Live vehicle utilisation chart"/>
        </>}
        {partialLoads.length > 0 && <details open={!loadRows.length}><summary>Passenger counts without capacity ({partialLoads.length})</summary>
          <ul>{partialLoads.map(bus => <li key={bus.vehicle_id}>{bus.vehicle_id.replace('MTA NYCT_', '')} · {bus.estimated_passengers} estimated passengers</li>)}</ul>
        </details>}
        {statusOnly.length > 0 && <details open={!loadRows.length}><summary>Reported occupancy status ({statusOnly.length})</summary>
          <ul>{statusOnly.map(bus => <li key={bus.vehicle_id}>{bus.vehicle_id.replace('MTA NYCT_', '')} · {bus.occupancy?.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ')}</li>)}</ul>
        </details>}
        {needsRecordedLoad && <section className="live-recorded-load" aria-labelledby="recorded-load-heading">
          <div className="live-recorded-heading"><h3 id="recorded-load-heading"><History size={17} aria-hidden="true"/>Recorded capacity readings</h3><span>Historical report</span></div>
          {recorded?.sample ? <>
            <p>Recorded MTA report <time dateTime={recorded.sample.source_time}>{nyTime.format(new Date(recorded.sample.source_time))}</time> · New York time</p>
            <p className="caption">{recordedRows.length} of {recorded.sample.vehicles.length} buses reported both values. The map shows current positions.</p>
            <CapacityChart rows={recordedRows} label="Recorded vehicle utilisation chart"/>
          </> : <p role="status">{!recorded ? 'Checking recorded reports…' : recorded.failed
            ? 'Could not load recorded reports.' : 'No paired readings were recorded for this selection in the last seven days.'}</p>}
        </section>}
      </>}
      {panel==='fleet'&&<><label>Find a bus, stop or destination<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Vehicle ID or place"/></label>
      <p className="caption" role="status">{matching.length} matching buses. Arrival and passenger estimates reflect each vehicle report.</p>
      <div className="vehicle-cards">{matching.map(bus => {
        const load=bus.estimated_passengers;
        const capacity=bus.estimated_capacity;
        const ratio=loadRatio(bus);
        const percentUsed=ratio===null?null:ratio*100;
        const occupancy=bus.occupancy?.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ');
        return <article className="vehicle-card" id={'bus-card-'+bus.vehicle_id} data-selected={mapBus===bus.vehicle_id} key={bus.vehicle_id} aria-label={'Bus '+bus.vehicle_id}>
          <header><strong><BusFront size={18} aria-hidden="true"/> {bus.vehicle_id.replace('MTA NYCT_','')}</strong><span>{route}</span></header>
          <h3>{bus.destination || 'Destination unavailable'}</h3>
          <div className="vehicle-stop"><MapPin size={17} aria-hidden="true"/><div><small>Next stop</small><strong>{bus.next_stop || 'Not reported'}</strong></div></div>
          <div className="vehicle-arrival"><Clock3 size={16} aria-hidden="true"/><span>{bus.expected_arrival ? nyTime.format(new Date(bus.expected_arrival)) : 'Arrival estimate unavailable'}</span></div>
          {bus.arrival_minutes_from_report!=null&&<p className="caption">{Math.round(bus.arrival_minutes_from_report)} minutes from report time</p>}
          <div className="vehicle-load"><Users size={17} aria-hidden="true"/><strong>{load ?? '?'}</strong><span>estimated passengers{capacity!=null?' / '+capacity+' capacity':''}</span></div>
          {ratio!==null&&percentUsed!==null&&<><div className="vehicle-load-track" role="meter" aria-label="Estimated capacity used" aria-valuemin={0} aria-valuemax={Math.max(100,percentUsed)} aria-valuenow={percentUsed}><span style={{width:Math.min(100,percentUsed)+'%',background:loadColor(bus)}}/></div><span className="caption">{percent.format(ratio)} of reported capacity</span></>}
          {occupancy&&<p className="vehicle-occupancy">{occupancy}</p>}
          <button type="button" onClick={()=>onLocateBus(bus.vehicle_id)}>Locate on map</button>
          <footer>Reported {nyTime.format(new Date(bus.recorded_at))} ? New York time</footer>
        </article>;
      })}</div>
      {!matching.length && visibleBuses.length > 0 && <p>No buses match this search. Try a vehicle ID, stop or destination.</p>}
      {!visibleBuses.length && buses.length > 0 && <p>No current reports for this destination.</p>}
      </>}
      {panel==='fleet'&&feeds.vehicles?.status === 'not_configured' && <p><a href="https://register.developer.obanyc.com/" target="_blank" rel="noreferrer">Request an MTA Bus Time key</a></p>}
      {(panel==='fleet'||panel==='compare')&&<p className="caption">Map markers show reported positions. Route lines show the archived GTFS geometry.</p>}
  </section>;
}
