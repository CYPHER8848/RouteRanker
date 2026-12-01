import {WorkspaceSkeleton} from './RouteSkeleton';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {CalendarDays, ChevronLeft, ChevronRight, Download, Save, Map, BarChart3} from 'lucide-react';
import {CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap} from 'react-leaflet';
import type {LatLngTuple} from 'leaflet';
import {downloadCsv} from './downloadCsv';
import 'leaflet/dist/leaflet.css';
import './timetable.css';

type Trip = {trip_id: string; departures: (number | null)[]; runtime_seconds: number};
type Pattern = {id: string; direction: string; distance_km: number | null; path: LatLngTuple[];
  stops: {name: string; stop_id: string; lat: number; lon: number}[]; trips: Trip[]};
type Schedule = {snapshot: string; sha256: string; source_url: string; patterns: Pattern[]};
type Draft = {hour: number; headway: string; hourlyCost: string; distanceCost: string};
const initialDraft: Draft = {hour: 7, headway: '', hourlyCost: '110', distanceCost: '2.00'};
const hourOf = (trip: Trip) => Math.floor(trip.departures[0]! / 3600);
const clock = (seconds: number | null) => seconds === null ? '—' :
  [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(unit => String(unit).padStart(2, '0')).join(':');
const show = (value: number | null) => value === null ? '—' : value.toLocaleString(undefined, {maximumFractionDigits: 2});

function FitPattern({pattern}: {pattern: Pattern}) {
  const map = useMap();
  useEffect(() => {
    if (pattern.stops.length) map.fitBounds(pattern.path.length ? pattern.path : pattern.stops.map(stop => [stop.lat, stop.lon]), {padding: [24, 24], maxZoom: 15});
    const observer = new ResizeObserver(() => map.invalidateSize({pan: false}));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map, pattern]);
  return null;
}

type ScheduleView = 'stops' | 'map' | 'impact';

function TimetablePattern({pattern, schedule, route, date, patternPicker, detailView, setDetailView, initialHour, onHour}: {
  pattern: Pattern; schedule: Schedule; route: string; date: string; patternPicker: ReactNode;
  detailView: ScheduleView; setDetailView: (view: ScheduleView) => void;
  initialHour?:number; onHour?:(hour:number)=>void;
}) {
  const storageKey = ['routeranker.timetable', route, date, schedule.sha256, pattern.id].join(':');
  const [draft, setDraft] = useState<Draft>(()=>({...initialDraft,hour:initialHour??initialDraft.hour}));
  const [hour, setHour] = useState(initialHour??hourOf(pattern.trips[0]));
  const reportHour=useRef(onHour);
  useEffect(()=>{reportHour.current=onHour},[onHour]);
  useEffect(()=>{reportHour.current?.(hour)},[hour]);
  const [mode, setMode] = useState<'baseline' | 'proposal'>('baseline');
  const [lineView, setLineView] = useState<'schedule' | 'sequence'>('schedule');
  const [indicatorView,setIndicatorView]=useState<'table'|'graph'>('table');
  const [compareDraft, setCompareDraft] = useState(false);
  const comparisonDialog = useRef<HTMLDialogElement>(null);
  const [fullDay, setFullDay] = useState(true);
  const timetableGrid = useRef<HTMLDivElement>(null);
  const [selectedStop, setSelectedStop] = useState(0);
  const [notice, setNotice] = useState('');
  const baseline = pattern.trips;
  const headway = Number(draft.headway);
  const hasProposal = draft.headway.trim() !== '' && Number.isInteger(headway) && headway >= 0 && headway <= 60;
  const start = draft.hour * 3600;
  const template = baseline.reduce((closest, trip) => Math.abs(trip.departures[0]! - start) < Math.abs(closest.departures[0]! - start) ? trip : closest);
  const proposal = hasProposal ? baseline.filter(trip => hourOf(trip) !== draft.hour) : baseline;
  if (hasProposal && headway > 0) {
    for (let departure = start; departure < start + 3600; departure += headway * 60) {
      proposal.push({
        trip_id: 'Draft ' + clock(departure),
        runtime_seconds: template.runtime_seconds,
        departures: template.departures.map(time => time === null ? null : time - template.departures[0]! + departure),
      });
    }
    proposal.sort((a, b) => a.departures[0]! - b.departures[0]!);
  }
  const maxHour = Math.max(23, hourOf(baseline[baseline.length - 1]));
  const visibleTrips = mode === 'proposal' && hasProposal ? proposal : baseline;
  const columns = fullDay ? visibleTrips : visibleTrips.filter(trip => hourOf(trip) === hour);
  useEffect(()=>{
    const grid=timetableGrid.current;
    if(!fullDay||!grid)return;
    const headers=Array.from(grid.querySelectorAll<HTMLTableCellElement>('thead th[data-origin-hour]'));
    const next=headers.find(header=>Number(header.dataset.originHour)>=hour)??headers.at(-1);
    if(next)grid.scrollLeft+=next.getBoundingClientRect().left-grid.getBoundingClientRect().left-(grid.querySelector('thead th')?.clientWidth??0);
  },[fullDay,hour,detailView,mode,draft]);
  const hours = Array.from({length: maxHour + 1}, (_, index) => {
    const before = baseline.filter(trip => hourOf(trip) === index).length;
    const after = proposal.filter(trip => hourOf(trip) === index).length;
    return {before, after};
  });
  const comparing = hasProposal && compareDraft;
  const chartMax = Math.max(1, ...hours.flatMap(slot => comparing ? [slot.before, slot.after] : [mode === 'proposal' ? slot.after : slot.before]));
  function indicators(trips: Trip[]) {
    const running = trips.reduce((total, trip) => total + trip.runtime_seconds / 3600, 0);
    const distance = pattern.distance_km === null ? null : trips.length * pattern.distance_km;
    const timeCost = draft.hourlyCost !== '' && Number.isFinite(Number(draft.hourlyCost)) && Number(draft.hourlyCost) >= 0 ? running * Number(draft.hourlyCost) : null;
    const kmCost = draft.distanceCost !== '' && Number.isFinite(Number(draft.distanceCost)) && Number(draft.distanceCost) >= 0 && distance !== null ? distance * Number(draft.distanceCost) : null;
    return [trips.length, running, distance, pattern.distance_km, trips.length ? running * 60 / trips.length : null,
      timeCost, kmCost, timeCost !== null && kmCost !== null ? timeCost + kmCost : null];
  }
  const before = indicators(baseline);
  const after = indicators(proposal);
  const measures = ['Departures', 'Running hours', 'Service km', 'Pattern length (km)', 'Mean running time (min)',
    'Time cost (USD)', 'Distance cost (USD)', 'Total cost (USD)'];
  const identifier = [route, date, pattern.id].join('-');

  function saveDraft() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
      setNotice('Draft saved in this browser.');
    } catch {
      setNotice('Browser storage is unavailable. Export the comparison to keep the assumptions.');
    }
  }
  function restoreDraft() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (!saved) {setNotice('No draft saved for this date and pattern.'); return;}
      const value: Draft = JSON.parse(saved);
      if (!Number.isInteger(value.hour) || value.hour < 0 || value.hour > maxHour ||
          [value.headway, value.hourlyCost, value.distanceCost].some(field => typeof field !== 'string')) throw Error();
      setDraft(value); setHour(value.hour); setMode('proposal'); setNotice('Saved draft restored.');
    } catch {
      setNotice('Could not restore this draft.');
    }
  }
  return <div className="timetable-layout">
    <nav className="timetable-rail" aria-label="Schedule detail">
      <button type="button" aria-pressed={detailView==='map'} onClick={()=>setDetailView('map')}><Map size={17}/>Map</button>
      <button type="button" aria-pressed={detailView==='stops'} onClick={()=>setDetailView('stops')}><CalendarDays size={17}/>Timetable</button>
      <button type="button" aria-pressed={detailView==='impact'} onClick={()=>setDetailView('impact')}><BarChart3 size={17}/>Indicators</button>
    </nav>
    <aside className="timetable-controls">
      <div className="timetable-pattern-panel">
        <h3>Line configuration</h3>
        {detailView!=='map'&&patternPicker}
        <dl>
          <div><dt>Origin</dt><dd>{pattern.stops[0].name}</dd></div>
          <div><dt>Destination</dt><dd>{pattern.stops[pattern.stops.length-1].name}</dd></div>
          <div><dt>Schedule source</dt><dd><a href={schedule.source_url}>{schedule.snapshot}</a></dd></div>
        </dl>
      </div>
      <div className="timetable-view-switch timetable-line-switch" role="group" aria-label="Line configuration views">
        <button type="button" aria-pressed={lineView==='schedule'} onClick={()=>setLineView('schedule')}>Schedule</button>
        <button type="button" aria-pressed={lineView==='sequence'} onClick={()=>setLineView('sequence')}>Stop sequence</button>
      </div>
      {lineView==='sequence'&&<ol className="timetable-stop-sequence" aria-label="Stops in route order">
        {pattern.stops.map((stop,index)=><li key={index}>
          <button type="button" aria-pressed={selectedStop===index} onClick={()=>{setSelectedStop(index);setDetailView('map');}}>
            <span>{index+1}</span>{stop.name}
          </button>
        </li>)}
      </ol>}
      <div className="timetable-schedule-fields" hidden={lineView!=='schedule'}>
      <div className="timetable-plan-heading">
        <h3>Frequency draft</h3>
        <span>{hasProposal ? 'Proposal' : 'Baseline'}</span>
      </div>
      <label>Service hour<select aria-label="Service hour" value={draft.hour} onChange={e => {const next = +e.target.value; setDraft({...draft, hour: next}); setHour(next);}}>
        {hours.map((_, index) => <option key={index} value={index}>{index}:00</option>)}
      </select></label>
      <label>Headway in minutes<input id="timetable-headway" type="number" min="0" max="60" step="1" value={draft.headway}
        onChange={e => {setDraft({...draft, headway: e.target.value}); setMode('proposal'); setHour(draft.hour);}}/></label>
      <p className="caption">Use a whole number from 1 to 60, or 0 to remove departures in that hour. New trips start at the hour and use stop-time offsets from the closest scheduled departure.</p>
      <details className="timetable-cost-settings"><summary>Cost assumptions</summary>
      <p className="caption">Editable example rates in USD. Use your agency's rates when available.</p>
      <label>Time cost per service hour (USD)<input type="number" min="0" step=".01" value={draft.hourlyCost} onChange={e => setDraft({...draft, hourlyCost: e.target.value})}/></label>
      <label>Distance cost per km (USD)<input type="number" min="0" step=".01" value={draft.distanceCost} onChange={e => setDraft({...draft, distanceCost: e.target.value})}/></label>
      </details>
      <div className="actions">
        <button disabled={!hasProposal} onClick={saveDraft}><Save size={15}/> Save draft</button>
        <button onClick={restoreDraft}>Restore</button>
        <button onClick={() => {setDraft(initialDraft); setMode('baseline'); setCompareDraft(false); setNotice('');}}>Reset</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      </div>
      <section className="timetable-production" aria-label="Production indicators">
        <h3>Production indicators</h3>
        <table>
          <thead><tr><th scope="col">Measure</th><th scope="col">Baseline</th>{comparing && <><th scope="col">Draft</th><th scope="col">Change</th></>}</tr></thead>
          <tbody>{[0, 1, 2, 4, 7].map(index => <tr key={index}>
            <th scope="row">{measures[index]}</th><td>{show(before[index])}</td>
            {comparing && <><td>{show(after[index])}</td><td>{
              before[index] == null || after[index] == null ? show(null) : show(after[index]! - before[index]!)
            }</td></>}
          </tr>)}</tbody>
        </table>
      </section>
    </aside>
    <div className="timetable-main">
      <div className="section-heading">
        <h3>Scheduled departures by hour</h3>
        <div className="actions">
          <span className="caption">{comparing ? 'Blue baseline / Amber draft' : hasProposal && mode==='proposal' ? 'Draft departures' : 'Baseline departures'}</span>
          <button type="button" disabled={!hasProposal} onClick={()=>{
            if(comparing) setCompareDraft(false);
            else comparisonDialog.current?.showModal();
          }}>{comparing?'Exit comparison':'Compare draft'}</button>
        </div>
      </div>
      <dialog ref={comparisonDialog} className="timetable-compare-dialog" aria-labelledby="timetable-compare-title">
        <h3 id="timetable-compare-title">Compare timetable draft</h3>
        <p>Compare the draft with the archived schedule for {route} on {date}. Changes to the draft update the chart and production indicators.</p>
        <form method="dialog" className="actions">
          <button value="compare" onClick={()=>setCompareDraft(true)}>Compare with baseline</button>
          <button value="cancel" autoFocus>Cancel</button>
        </form>
      </dialog>
      <div className="timetable-bars" role="group" aria-label="Select service hour">
        {hours.map((slot, index) => <button key={index} aria-pressed={index === hour} onClick={() => {setHour(index); setDetailView('stops');}}
          title={index + ':00 · ' + (comparing || mode==='baseline' ? slot.before : slot.after) + ' departures' + (comparing ? ' · ' + slot.after + ' proposed' : '')}
          aria-label={index + ':00, ' + (comparing || mode==='baseline' ? slot.before : slot.after) + ' departures' + (comparing ? ', ' + slot.after + ' proposed' : '')}>
          <span className="timetable-bar-track"><i style={{height: 100 * (comparing || mode==='baseline' ? slot.before : slot.after) / chartMax + '%'}}/>{comparing && <i style={{height: 100 * slot.after / chartMax + '%'}}/>}</span>{String(index).padStart(2, '0')}
        </button>)}
      </div>
      {detailView==='stops'&&<>
      <div className="timetable-toolbar">
        <div className="hour-result-switch" role="group" aria-label="Timetable version">
          <button aria-pressed={mode === 'baseline' || !hasProposal} onClick={() => setMode('baseline')}>Baseline</button>
          <button disabled={!hasProposal} aria-pressed={mode === 'proposal' && hasProposal} onClick={() => setMode('proposal')}>Proposal</button>
        </div>
        <label>Show trips<select aria-label="Show trips" value={fullDay?'day':'hour'} onChange={event=>setFullDay(event.target.value==='day')}>
          <option value="hour">Selected hour</option><option value="day">Full service day</option>
        </select></label>
        <div className="actions">
          <button aria-label="Previous hour" disabled={!hour} onClick={() => setHour(hour - 1)}><ChevronLeft size={16}/></button>
          <strong>{hour}:00</strong>
          <button aria-label="Next hour" disabled={hour >= maxHour} onClick={() => setHour(hour + 1)}><ChevronRight size={16}/></button>
          <button type="button" onClick={() => {
            setDraft({...draft, hour});setLineView('schedule');
            requestAnimationFrame(()=>document.getElementById('timetable-headway')?.focus());
          }}>Edit this hour</button>
        </div>
        <button onClick={() => {
          const useProposal = hasProposal && mode === 'proposal';
          downloadCsv(identifier + '-timetable.csv', [
            ['route', 'service_date', 'schedule_sha256', 'pattern', 'version', 'trip_id', 'stop_sequence', 'stop_id', 'stop_name', 'departure'],
            ...(useProposal ? proposal : baseline).flatMap(trip => pattern.stops.map((stop, index) =>
              [route, date, schedule.sha256, pattern.id, useProposal ? 'proposal' : 'baseline', trip.trip_id, index + 1, stop.stop_id, stop.name, trip.departures[index] === null ? null : clock(trip.departures[index])])),
          ]);
        }}><Download size={16}/> Export timetable</button>
      </div>
      {columns.length ? <div ref={timetableGrid} className="timetable-scroll" tabIndex={0} role="region" aria-label="Stop-by-trip timetable">
        <table><thead><tr><th scope="col">Stop</th>{columns.map(trip => <th key={trip.trip_id} scope="col" data-origin-hour={hourOf(trip)} title={trip.trip_id}>{clock(trip.departures[0])}</th>)}</tr></thead>
          <tbody>{pattern.stops.map((stop, index) => <tr key={index} data-selected={selectedStop === index}>
            <th scope="row"><button aria-pressed={selectedStop === index} onClick={() => setSelectedStop(index)}>{stop.name}</button></th>
            {columns.map(trip => <td key={trip.trip_id}>{clock(trip.departures[index])}</td>)}
          </tr>)}</tbody></table>
      </div> : <p className="notice">No origin departures in this service hour. Choose another hour above.</p>}
      <p className="caption">Trips are grouped by departure from the origin. Times at or above 24:00 belong to the same GTFS service day.</p>
      </>}
      {detailView==='map'&&<div className="timetable-map">
        <div className="timetable-map-controls">{patternPicker}
          <div className="timetable-map-terminals">
            <span><b>Start</b> {pattern.stops[0].name}</span>
            <span><b>End</b> {pattern.stops.at(-1)?.name}</span>
          </div>
        </div>
        <label>Map stop<select value={selectedStop} onChange={event=>setSelectedStop(Number(event.target.value))}>
          {pattern.stops.map((stop,index)=><option key={index} value={index}>{stop.name}</option>)}
        </select></label>
        <MapContainer center={[pattern.stops[0].lat, pattern.stops[0].lon]} zoom={12} style={{height: 280}} scrollWheelZoom={false}>
          <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"/>
          <FitPattern pattern={pattern}/>
          <Polyline positions={pattern.path} pathOptions={{color: '#155e63'}}/>
          {pattern.stops.map((stop, index) => {
            const terminal = index===0 ? 'Start' : index===pattern.stops.length-1 ? 'End' : null;
            const color = terminal==='Start' ? '#176d49' : terminal==='End' ? '#9b3535' : '#155e63';
            return <CircleMarker key={index} center={[stop.lat, stop.lon]} radius={terminal ? 9 : selectedStop===index ? 7 : 4}
              pathOptions={{color,fillColor:selectedStop===index?'#e5a13d':color,fillOpacity:0.9}}
              eventHandlers={{click: () => setSelectedStop(index)}}>
              <Tooltip permanent={!!terminal} direction={terminal==='End'?'left':'right'}>
                {terminal ? terminal+' ? '+stop.name : stop.name}
              </Tooltip>
            </CircleMarker>;
          })}
        </MapContainer>
      </div>}
      {detailView==='impact'&&<>
      <div className="section-heading"><h3>Production and costs</h3><button disabled={!hasProposal} onClick={() => downloadCsv(identifier + '-impact.csv', [
        ['route', 'service_date', 'schedule_sha256', 'pattern', 'edited_hour', 'headway_min', 'hour_cost_usd', 'km_cost_usd', 'measure', 'baseline', 'proposal'],
        ...measures.map((label, i) => [route, date, schedule.sha256, pattern.id, draft.hour, headway, draft.hourlyCost, draft.distanceCost, label, before[i], after[i]]),
      ])}><Download size={16}/> Export comparison</button></div>
      <div className="hour-result-switch" role="group" aria-label="Indicator display">
        <button type="button" aria-pressed={indicatorView==='table'} onClick={()=>setIndicatorView('table')}>Table</button>
        <button type="button" aria-pressed={indicatorView==='graph'} onClick={()=>setIndicatorView('graph')}>Graph</button>
      </div>
      {indicatorView==='graph' ? <div className="timetable-indicator-graphs">
        <p className="caption">Each measure has its own scale, starting at zero.</p>
        {measures.map((label,index)=>{
          const series=[{label:'Baseline',value:before[index]}];
          if(hasProposal) series.push({label:'Proposal',value:after[index]});
          const max=Math.max(0,...series.map(row=>row.value??0));
          return <section key={label}>
            <h4>{label}</h4>
            <div className="timetable-indicator-series">{series.map(row=><div className="timetable-indicator-bar" key={row.label}>
              <strong>{row.value===null?'Unavailable':show(row.value)}</strong>
              <span className="timetable-indicator-track" aria-hidden="true">
                {row.value!==null&&<i data-series={row.label} style={{height:max>0?100*row.value/max+'%':'0%'}}/>}
              </span>
              <span>{row.label}</span>
            </div>)}</div>
          </section>;
        })}
      </div> :
      <div className="scroll"><table><thead><tr><th>Measure</th><th>Baseline</th><th>Proposal</th><th>Change</th></tr></thead>
        <tbody>{measures.map((label, index) => {
          const delta = hasProposal && before[index] !== null && after[index] !== null ? after[index] - before[index] : null;
          return <tr key={label}><th scope="row">{label}</th><td>{show(before[index])}</td><td>{show(hasProposal ? after[index] : null)}</td><td>{delta !== null && delta > 0 ? '+' : ''}{show(delta)}</td></tr>;
        })}</tbody>
      </table></div>}
      <p className="caption">Costs use the editable rates under Cost assumptions. Fleet assignments, layovers and driver duties require a separate feasibility review.</p>
      </>}
    </div>
  </div>;
}

export default function Timetable({route, serviceDate, initialHour, onHour}: {route: string; serviceDate?: string;initialHour?:number;onHour?:(hour:number)=>void}) {
  const [detailView, setDetailView] = useState<ScheduleView>('stops');
  const [localDate, setDate] = useState('2026-09-15');
  const date = serviceDate ?? localDate;
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [patternId, setPatternId] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!date) return;
    const controller = new AbortController();
    setSchedule(null); setError(''); setLoading(true);
    fetch('/api/pilot/timetable?' + new URLSearchParams({route, service_date: date}), {signal: controller.signal})
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw Error(data.detail || 'Could not load the schedule.');
        if (!controller.signal.aborted) {setSchedule(data); setPatternId(data.patterns[0]?.id || '');}
      }).catch(error => {if (!controller.signal.aborted) setError(error.message);})
      .finally(() => {if (!controller.signal.aborted) setLoading(false);});
    return () => controller.abort();
  }, [route, date]);
  const pattern = schedule?.patterns.find(item => item.id === patternId);
  const patternPicker = schedule && <label>Direction and stop pattern<select aria-label="Direction and stop pattern" value={patternId} onChange={e => setPatternId(e.target.value)}>
        {schedule.patterns.map(item => <option key={item.id} value={item.id}>Towards {item.stops[item.stops.length - 1].name} · Direction {item.direction} · {item.stops.length} stops · {item.trips.length} trips</option>)}
      </select></label>;
  return <section className="timetable-workspace">
    {serviceDate === undefined && <div className="timetable-filters">
      <label><CalendarDays size={16}/> Service date<input type="date" value={date} onChange={e => {setSchedule(null); setLoading(false); setError(''); setDate(e.target.value);}}/></label>
    </div>}
    {loading && <WorkspaceSkeleton label="Loading archived timetable"/>}
    {error && <p role="alert">{error}</p>}
    {!date && <p>Select a service date to inspect the archived schedule.</p>}

    {schedule && !pattern && <p>No scheduled patterns were found for this route and date.</p>}
    {schedule && pattern && <TimetablePattern key={date + pattern.id + (initialHour??"")} pattern={pattern} schedule={schedule} route={route} date={date} patternPicker={patternPicker} detailView={detailView} setDetailView={setDetailView} initialHour={initialHour} onHour={onHour}/>}
  </section>;
}
