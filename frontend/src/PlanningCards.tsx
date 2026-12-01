import {Download} from 'lucide-react';
import type {ReactNode} from 'react';
import {downloadCsv} from './downloadCsv';
import './scenarioComparison.css';
export type Row=Record<string,any>;
export const number=(v:any,d=1)=>v==null?'Unavailable':typeof v==='number'?v.toLocaleString(undefined,{maximumFractionDigits:d}):String(v);
export function Metrics({items}:{items:{label:string;value:any;hint?:string}[]}){return <div className="metrics">{items.map(x=><article key={x.label}><span>{x.label}</span><strong>{number(x.value)}</strong><small>{x.hint}</small></article>)}</div>}
export function Evidence({children}:{children:ReactNode}){return <details className="evidence"><summary>Sources, coverage and assumptions</summary>{children}</details>}
export function ForecastCard({forecast:f}:{forecast:Row}){return <section><div className="section-heading"><h2>{f.route} · {f.target_date}</h2><span className="badge">{f.status?.replaceAll('_',' ')}</span></div><Metrics items={[{label:'Predicted daily boardings',value:f.prediction,hint:'Both directions combined'},{label:'Scheduled departures',value:f.scheduled_trips,hint:'Issue-time eligible schedule'},{label:'Released actual',value:f.actual,hint:f.actual_status},{label:'History released through',value:f.available_through}]}/>{f.fallback_reason&&<p className="notice">{f.fallback_reason}</p>}<p className="caption">Experimental daily prediction. Occupancy and direction-specific demand are not inferred.</p><Evidence><dl>{['model_version','issued_at','created_at','data_version','schedule_snapshot','reporting_delay_policy','pipeline_sha256'].map(k=><div key={k}><dt>{k.replaceAll('_',' ')}</dt><dd>{number(f[k])}</dd></div>)}</dl></Evidence></section>}
const scenarioMeasures = [
  {key: 'scheduled_trips', label: 'Scheduled departures', unit: 'departures per day'},
  {key: 'scheduled_hours', label: 'Scheduled service hours', unit: 'bus-hours per day'},
  {key: 'rides', label: 'Daily boardings', unit: 'boardings per day'},
  {key: 'rides_per_trip', label: 'Boardings per departure', unit: 'boardings per scheduled departure'},
  {key: 'rides_per_hour', label: 'Boardings per service hour', unit: 'boardings per scheduled bus-hour'},
] as const;

const signed = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2, signDisplay: 'exceptZero'});

export function ScenarioCard({scenario}: {scenario: Row}) {
  const comparisons = scenarioMeasures.map(measure => {
    const baseline: number | null = scenario.baseline[measure.key] ?? null;
    const proposed: number | null = scenario.proposed[measure.key] ?? null;
    const delta: number | null = scenario.delta[measure.key] ?? null;
    const percent = delta != null && baseline != null && baseline > 0 ? 100 * delta / baseline : null;
    return {...measure, baseline, proposed, delta, percent};
  });
  const minutes = scenario.assumed_hours_per_departure == null ? null : scenario.assumed_hours_per_departure * 60;
  const assumptions: string[] = scenario.assumptions ?? [];
  const demandBasis = scenario.demand_source === 'forecast' ? 'Forecast daily boardings' : 'Observed boarding estimate';
  const provenance = [
    ['Dataset version', scenario.data_version],
    ['Schedule snapshot', scenario.schedule_snapshot],
    ['Previous service day snapshot', scenario.prior_schedule_snapshot],
    ['Forecast ID', scenario.forecast_id],
    ['Model version', scenario.model_version],
    ['Replay session', scenario.session_id],
    ['Scenario ID', scenario.id],
  ];

  function downloadScenario() {
    const headings = [
      'route', 'service_date', 'scenario_id', 'scenario_title', 'scenario_type', 'demand_source', 'measure', 'unit',
      'baseline', 'proposed', 'change', 'change_percent', 'data_version', 'schedule_snapshot', 'prior_schedule_snapshot',
      'forecast_id', 'model_version', 'replay_session_id', 'demand_multiplier', 'assumed_minutes_per_departure', 'assumptions',
    ];
    const rows = comparisons.map(metric => [
      scenario.route, scenario.date, scenario.id, scenario.title, 'hypothetical', scenario.demand_source, metric.label, metric.unit,
      metric.baseline, metric.proposed, metric.delta, metric.percent, scenario.data_version, scenario.schedule_snapshot,
      scenario.prior_schedule_snapshot, scenario.forecast_id, scenario.model_version, scenario.session_id,
      scenario.demand_multiplier, minutes, assumptions.join(' '),
    ]);
    downloadCsv(`routeranker-${scenario.route}-${scenario.date}-scenario-${scenario.id}.csv`, [headings, ...rows]);
  }

  return <section className="scenario-comparison">
    <div className="section-heading">
      <h2>{scenario.title} · {scenario.route}</h2>
      <span className="badge">Hypothetical · {scenario.date}</span>
    </div>
    <p className="scenario-demand">{demandBasis} · {number(scenario.demand_multiplier, 2)}× demand assumption</p>
    <p className="notice"><strong>Service change</strong>{comparisons.filter(metric=>['scheduled_trips','scheduled_hours','rides_per_trip'].includes(metric.key)).map(metric=>
      <span key={metric.key}> ? {metric.delta==null?'Unavailable':signed.format(metric.delta)} {metric.unit}</span>)}
    </p>
    <div className="scenario-side-by-side" aria-label="Current and proposed service">
      {(['baseline','proposed'] as const).map((side)=><article key={side}>
        <h3>{side==='baseline'?'Current service':'Proposed service'}</h3>
        <dl>{comparisons.slice(0,4).map(metric=><div key={metric.key}><dt>{metric.label}</dt><dd>{number(metric[side],metric.key==='scheduled_trips'?0:1)}<small>{metric.unit}</small></dd></div>)}</dl>
      </article>)}
    </div>
    <div className="scenario-evidence-needs">
      <h3>Evidence needed before implementation</h3>
      <ul><li><strong>Vehicle availability</strong> requires fleet assignments, vehicle schedules and driver availability.</li><li><strong>Actual crowding</strong> requires passenger loads, capacity and boarding/alighting observations by trip and time.</li><li><strong>Passenger benefits</strong> require waiting-time, reliability and accessibility evaluation.</li></ul>
      <p>The comparison estimates demand relative to scheduled supply using the selected demand assumption.</p>
    </div>
    <div className="scroll"><table aria-label={`Baseline and proposed service for ${scenario.route} on ${scenario.date}`}>
      <thead><tr><th scope="col">Measure</th><th scope="col">Baseline</th><th scope="col">Proposed</th><th scope="col">Change</th></tr></thead>
      <tbody>{comparisons.map(metric => <tr key={metric.key}>
        <th scope="row">{metric.label}</th>
        <td>{number(metric.baseline, 2)}</td>
        <td>{number(metric.proposed, 2)}</td>
        <td>{metric.delta == null ? 'Unavailable' : signed.format(metric.delta)}
          {metric.percent != null && <small>{signed.format(metric.percent)}%</small>}
        </td>
      </tr>)}</tbody>
    </table></div>
    {scenario.proposed.scheduled_trips === 0 && <p className="notice">The proposal removes all scheduled departures. Boarding rates have a zero service denominator.</p>}
    <p className="caption">Baseline assumed service-hour exposure per departure: {number(minutes)} minutes. Percentage changes use each measure’s baseline.</p>
    <button className="scenario-export" type="button" onClick={downloadScenario}><Download size={16} aria-hidden="true"/>Download scenario CSV</button>
    <Evidence>
      <ul>{assumptions.map(item => <li key={item}>{item}</li>)}</ul>
      <dl>{provenance.filter(([, value]) => value != null).map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </Evidence>
  </section>;
}
export function ModelEvaluation({models}:{models:Row[]}){const meta=models[0]?.metadata;if(!meta)return <section>No model evaluation is installed.</section>;const scores=meta.metrics||[];return <section><div className="section-heading"><h2>Daily forecast evaluation</h2><span className="badge">Retrospective experiment</span></div><p>Training through {meta.train_end}; eligible validation from {meta.validation_start} through {meta.validation_end}. Testing: {meta.test_start} to {meta.test_end}. Historical cutoffs were reconstructed after the outcome period.</p>{meta.validation_timing_note&&<p className="notice">{meta.validation_timing_note}</p>}<div className="scroll"><table><thead><tr><th>Period</th><th>Candidate</th><th>Observations</th><th>MAE (boardings/day)</th><th>RMSE</th><th>WAPE</th></tr></thead><tbody>{scores.map((s:Row)=><tr key={s.split+s.model}><td>{s.split}</td><td>{s.model.replaceAll('_',' ')}</td><td>{number(s.rows,0)}</td><td>{number(s.MAE)}</td><td>{number(s.RMSE)}</td><td>{s.WAPE==null?'Unavailable':number(s.WAPE*100,2)+'%'}</td></tr>)}</tbody></table></div><p className="caption">Validation selects the candidate. Test results assess that choice. WAPE is aggregate absolute error divided by total observed boardings; it is not classification accuracy. Models remain experimental.</p><details><summary>Model identity and availability assumptions</summary><pre>{JSON.stringify({model_id:models[0].id,features:meta.features,reporting_delay_complete_days:meta.reporting_delay_complete_days,freeze_interpretation:meta.freeze_interpretation},null,2)}</pre></details></section>}
