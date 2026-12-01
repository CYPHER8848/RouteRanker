import AnalysisSwitch from './AnalysisSwitch';
import {useState} from 'react';
import {downloadCsv} from './downloadCsv';
import {Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import {Metrics, number, type Row} from './PlanningCards';

const time = (h:number) => String(h).padStart(2,'0') + ':00';

type Props = {
  route:string; date:string; rows:Row[]; selected:number; priorities:Row[];
  resultView:"chart"|"table"; onResultView:(mode:"chart"|"table")=>void;
  onHour:(hour:number)=>void; onRoute:(route:string)=>void;
};

function ServiceTest({departures, hours}:{departures:number; hours:number}) {
  const [extra,setExtra] = useState('1');
  const additional = Number(extra);
  const valid = extra.trim() !== '' && Number.isInteger(additional) && additional >= 0;
  return <div className="service-test">
    <label>Additional departures in this hour<input type="number" min="0" step="1" value={extra} onChange={e=>setExtra(e.target.value)}/></label>
    {valid ? <table><thead><tr><th>Measure</th><th>Scheduled</th><th>Scenario</th><th>Change</th></tr></thead><tbody>
      <tr><th>Departures</th><td>{departures}</td><td>{departures+additional}</td><td>+{additional}</td></tr>
      <tr><th>Bus-hours</th><td>{number(hours,2)}</td><td>{number(hours*(departures+additional)/departures,2)}</td><td>+{number(hours*additional/departures,2)}</td></tr>
    </tbody></table> : <p role="alert">Enter a whole number of additional departures, zero or greater.</p>}
    <p className="caption">Planning estimate using this hour’s scheduled bus-hours per departure. Actual vehicle requirements depend on trip timing and available buses.</p>
  </div>;
}

export default function HourReview({route,date,rows,selected,priorities,onHour,onRoute,resultView,onResultView}:Props) {
  const row = rows.find(r=>r.hour===selected);
  if (!row) return null;
  const released = row.observation_status !== 'not_yet_replayed';
  const gap = row.boardings != null && row.prior_same_weekday_median != null ? row.boardings-row.prior_same_weekday_median : null;
  const completed = rows.filter(item => item.observation_status !== 'not_yet_replayed' && item.boardings != null);
  const exceptions = completed.filter(item => item.comparison_dates === 2 && item.prior_same_weekday_median != null)
    .map((item): Row => ({...item, difference: item.boardings-item.prior_same_weekday_median}))
    .sort((a,b) => Math.abs(b.difference)-Math.abs(a.difference));
  const selectBar = (event:{activeLabel?:unknown}) => {
    if(event.activeLabel == null) return;
    const h=Number(event.activeLabel);
    if(Number.isInteger(h) && h>=0 && h<24) onHour(h);
  };
  return <section className="hour-review">
    <div className="section-heading"><div><small>HISTORICAL HOUR REVIEW</small><h2>{route} demand and service</h2></div>
      <label>Inspect source hour<select value={selected} onChange={e=>onHour(Number(e.target.value))}>{rows.map(r=><option value={r.hour} key={r.hour}>{time(r.hour)}</option>)}</select></label></div>
    <p>{date} · {time(selected)}–{time(selected+1)} · New York · Both directions</p>
    <Metrics items={[
      {label:'Recorded boardings',value:row.boardings,hint:released?'Published route estimate':'Awaiting playback'},
      {label:'Prior weekday median',value:row.prior_same_weekday_median,hint:row.comparison_dates+' of 2 prior matching weekdays'},
      {label:'Scheduled departures',value:row.scheduled_departures,hint:'Same route and source hour'}
    ]}/>
    {gap!=null && <p>{number(Math.abs(gap))} boardings {gap<0?'below':gap>0?'above':'from'} the comparison median.</p>}
    <div className="hour-action-desk">
      <h3>Hours requiring closer inspection</h3>
      <p className="caption">Completed hours ordered by absolute change from two previous matching weekdays. These comparisons identify demand changes for review.</p>
      {exceptions.length ? <div className="scroll"><table aria-label="Hourly demand changes"><thead><tr><th>Source hour</th><th>Recorded</th><th>Prior median</th><th>Change</th><th>Scheduled departures</th></tr></thead>
        <tbody>{exceptions.slice(0,6).map(item=><tr key={item.hour} data-selected={item.hour===selected}><th><button type="button" aria-pressed={item.hour===selected} onClick={()=>onHour(item.hour)}>{time(item.hour)}</button></th><td>{number(item.boardings)}</td><td>{number(item.prior_same_weekday_median)}</td><td>{item.difference>0?'+':''}{number(item.difference)}</td><td>{number(item.scheduled_departures)}</td></tr>)}</tbody></table></div>
        : <p>Advance playback to reveal hours with two prior weekday observations.</p>}
      <button type="button" disabled={!completed.length} onClick={()=>downloadCsv(`hour-review-${route}-${date}.csv`,[
        ['route','source_date','hour','boardings','prior_weekday_median','comparison_dates','scheduled_departures','scheduled_bus_hours'],
        ...completed.map(item=>[route,date,item.hour,item.boardings,item.prior_same_weekday_median,item.comparison_dates,item.scheduled_departures,item.scheduled_hours]),
      ])}>Download completed-hour review</button>
    </div>
    <AnalysisSwitch label="Hourly review" panels={[
      {label:'Results',content:<>    <div className="hour-result-switch" role="group" aria-label="Hourly evidence display">
      <button type="button" aria-pressed={resultView==='chart'} onClick={()=>onResultView('chart')}>Chart</button>
      <button type="button" aria-pressed={resultView==='table'} onClick={()=>onResultView('table')}>Table</button>
    </div>
    {resultView==='table'&&<div className="scroll hour-data-table"><table aria-label="Hourly ridership and scheduled service">
      <thead><tr><th scope="col">Hour</th><th scope="col">Boardings</th><th scope="col">Prior median</th><th scope="col">Departures</th><th scope="col">Bus-hours</th></tr></thead>
      <tbody>{rows.map(item=><tr key={item.hour} data-selected={item.hour===selected}>
        <th scope="row"><button type="button" aria-label={'Inspect '+time(item.hour)} aria-pressed={item.hour===selected} onClick={()=>onHour(item.hour)}>{time(item.hour)}</button></th>
        <td>{number(item.boardings)}</td><td>{number(item.prior_same_weekday_median)}</td><td>{number(item.scheduled_departures)}</td><td>{number(item.scheduled_hours,2)}</td>
      </tr>)}</tbody>
    </table></div>}
    {resultView==='chart'&&['boardings','scheduled_hours'].map(field=><div key={field}><h3>{field==='boardings'?'Boardings and prior weekday median':'Scheduled bus-hours'}</h3>
      <ResponsiveContainer width="100%" height={145}><ComposedChart data={rows} onClick={selectBar}>
        <CartesianGrid vertical={false} strokeDasharray="3 3"/><XAxis dataKey="hour" ticks={[0,4,8,12,16,20,23]} tickFormatter={time}/><YAxis width={48}/>
        <Tooltip labelFormatter={h=>time(Number(h))}/><Bar dataKey={field} name={field==='boardings'?'Recorded boardings':'Scheduled bus-hours'} fill={field==='boardings'?'#087f8c':'#64748b'} isAnimationActive={false}/>
        {field==='boardings'&&<Line dataKey="prior_same_weekday_median" name="Prior weekday median" stroke="#a86510" dot={false} strokeDasharray="4 3" isAnimationActive={false}/>}
        <ReferenceLine x={selected} stroke="#334155"/>
      </ComposedChart></ResponsiveContainer></div>)}
    <p className="caption">Recorded results cover completed playback hours. The reference uses observations from 7 and 14 days earlier.</p>
</>},
      {label:'Test a service change',content:<>    {row.scheduled_departures>0 && row.scheduled_hours>0 ? <ServiceTest key={selected} departures={row.scheduled_departures} hours={row.scheduled_hours}/> :
      <p className="caption">{released?'Service scenario unavailable for this hour. A positive matched schedule is required.':'Advance playback to inspect this hour’s service.'}</p>}
</>},
      {label:'Network hours to review',content:<>      <p className="caption">Largest boarding increases among completed hours, one hour per route. Each comparison has two prior matching weekdays.</p>
      {priorities.map(item=><button className="review-choice" key={item.route} onClick={()=>{onRoute(item.route);onHour(item.hour)}}><strong>{item.route} · {time(item.hour)}</strong><span>+{number(item.difference)} boardings</span></button>)}
      {!priorities.length&&<p>No qualifying increases in the completed hours.</p>}
</>},
    ]}/>
  </section>;
}
