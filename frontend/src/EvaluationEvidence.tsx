import {Bar,BarChart,CartesianGrid,Legend,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import {WorkspaceSkeleton} from './RouteSkeleton';
import {useEffect,useState} from 'react';
import {Metrics,number,type Row} from './PlanningCards';

function ErrorTable({rows,dimension}:{rows:Row[];dimension:string}){
 return <div className="scroll"><table><thead><tr><th>{dimension.replaceAll('_',' ')}</th><th>Model</th><th>Scored targets</th><th>MAE (boardings/day)</th><th>RMSE</th><th>WAPE</th><th>Mean signed error</th></tr></thead><tbody>{rows.map((r,i)=><tr key={i}><td>{r[dimension]}</td><td>{r.model.replaceAll('_',' ')}</td><td>{number(r.rows,0)}</td><td>{number(r.MAE)}</td><td>{number(r.RMSE)}</td><td>{r.WAPE==null?'Unavailable':number(r.WAPE*100,2)+'%'}</td><td>{number(r.bias)}</td></tr>)}</tbody></table></div>
}

export default function EvaluationEvidence({route,context,onPlan}:{route:string;context:string;onPlan?:()=>void}){
 const[data,S]=useState<Row|null>(null),[error,E]=useState(''),[split,P]=useState('test'),[all,A]=useState(false);
 useEffect(()=>{const c=new AbortController();S(null);E('');fetch('/api/evaluation?x=1'+context,{signal:c.signal}).then(async r=>{const x=await r.json();if(!r.ok)throw Error(typeof x.detail==='string'?x.detail:'Evaluation unavailable');S(x)}).catch(e=>{if(e.name!=='AbortError')E(String(e))});return()=>c.abort()},[context]);
 if(error)return <section role="alert">{error}</section>;
 if(!data)return <WorkspaceSkeleton label="Loading evaluation evidence"/>;
 if(data.status!=='available')return <section><h2>Evaluation evidence unavailable</h2><p>{data.reason}</p></section>;
 const r=data.report,models=[r.selected_by_validation,'seasonal_mean4'];
 const pick=(rows:Row[])=>rows.filter(x=>x.split===split&&models.includes(x.model));
 const coverage=r.route_coverage.filter((x:Row)=>x.split===split);
 const expected=coverage.reduce((s:number,x:Row)=>s+x.expected,0),scored=coverage.reduce((s:number,x:Row)=>s+x.scored,0),generated=coverage.reduce((s:number,x:Row)=>s+x.generated,0);
 const demand=r.alignment.demand_without_schedule,supply=r.alignment.schedule_without_demand;
 const selectedDemand=demand.filter((x:Row)=>x.scope==='selected_network'),selectedSupply=supply.filter((x:Row)=>x.scope==='selected_network');
 const sum=(xs:Row[])=>xs.reduce((s,x)=>s+x.affected_route_dates,0);
 const routeRows=pick(r.by_route).filter(x=>x.bus_route===route);
 const published=pick(r.target_quality?.published_vs_analysis_same_scored_population??[]);
 const sensitivity=published.flatMap(row=>{
  const analysis=pick(r.overall??[]).find(x=>x.model===row.model&&x.rows===row.rows&&typeof x.MAE==='number');
  return analysis ? [{model:row.model.replaceAll('_',' '),published:row.MAE,analysis:analysis.MAE}] : [];
 });
 return <>
  <section><h2>Evaluation coverage and diagnostics</h2><p>The frozen daily candidate and seasonal mean are compared on identical route/date targets. These are historical results, not prospective acceptance.</p>
   <label>Evaluation partition<select value={split} onChange={e=>P(e.target.value)}><option value="test">Test: {r.test_start} to {r.test_end}</option><option value="validation">Validation audit: {r.original_validation_start} to {r.validation_end}</option></select></label>
   <Metrics items={[{label:'Original candidate targets',value:expected},{label:'Valid scored targets',value:scored},{label:'Stored prediction coverage',value:number(expected?generated/expected*100:null,2)+'%'},{label:'Excluded from scoring',value:expected-scored}]}/>
   <p className="notice">{r.validation_timing_note} Eligible validation dates: {r.validation_start} to {r.validation_end}.</p>
   <p className="caption">{r.units}. Issue time: {r.issue_time}. Horizon: {r.horizon}. {r.reporting_policy}.</p>
   <h3>{route} forecast errors</h3>
   {routeRows.length ? <ResponsiveContainer width="100%" height={220}>
    <BarChart data={routeRows.map(row=>({...row,label:row.model.replaceAll('_',' ')}))}>
     <CartesianGrid vertical={false}/><XAxis dataKey="label"/><YAxis/>
     <Tooltip labelFormatter={(label,points)=>label+' / '+(points[0]?.payload.rows??0)+' targets'}/>
     <Bar dataKey="MAE" name="MAE (boardings/day)" fill="#1e40af" isAnimationActive={false}/>
    </BarChart>
   </ResponsiveContainer>:<p className="caption">No scored targets for this route in the selected partition.</p>}
   <details><summary>Target quality sensitivity</summary>
    <p className="caption">Compares error using published boardings and analysis targets on the same scored population.</p>
    {sensitivity.length ? <ResponsiveContainer width="100%" height={230}>
     <BarChart data={sensitivity}><CartesianGrid vertical={false}/><XAxis dataKey="model"/><YAxis/><Tooltip/><Legend/>
      <Bar dataKey="analysis" name="Analysis targets MAE" fill="#1e40af" isAnimationActive={false}/>
      <Bar dataKey="published" name="Published targets MAE" fill="#94a3b8" isAnimationActive={false}/>
     </BarChart>
    </ResponsiveContainer>:<p className="caption">No verified comparable pair is available in this partition.</p>}
   </details>
   {onPlan&&<button type="button" onClick={onPlan}>Open timetable for {route}</button>}
   <h3>Day-type errors</h3><ErrorTable rows={pick(r.by_day_type)} dimension="day_type"/>
   <h3>Demand-level errors</h3><ErrorTable rows={pick(r.by_demand_band)} dimension="demand_band"/>
   <p className="caption">Training-only demand cutpoints: {r.demand_band_definition.training_only_tertile_cutpoints.map((v:number)=>number(v)).join(', ')} boardings/day. Bands use actual target demand for error analysis only; they are not predictors or forecast eligibility rules.</p>
   <h3>Monthly errors</h3><ErrorTable rows={pick(r.by_month)} dimension="month"/>
   <h3>Route errors</h3><label><input type="checkbox" checked={all} onChange={e=>A(e.target.checked)}/> Show all study routes</label><ErrorTable rows={pick(r.by_route).filter(x=>all||x.bus_route===route)} dimension="bus_route"/>
   <details><summary>Coverage and excluded targets</summary><div className="scroll"><table><thead><tr><th>Route</th><th>Expected targets</th><th>Stored predictions</th><th>Valid scored targets</th><th>Prediction coverage</th><th>Scored coverage</th></tr></thead><tbody>{coverage.map((x:Row)=><tr key={x.bus_route}><td>{x.bus_route}</td><td>{x.expected}</td><td>{x.generated}</td><td>{x.scored}</td><td>{number(x.prediction_coverage*100,2)}%</td><td>{number(x.evaluation_coverage*100,2)}%</td></tr>)}</tbody></table></div><p>{r.excluded_targets.length===0?'No targets excluded from these evaluation partitions.':'Excluded targets and reasons are included in the evidence download.'}</p><pre>{JSON.stringify(r.coverage.filter((x:Row)=>x.split===split),null,2)}</pre></details>
  </section>
  <section><h2>Demand and schedule matching gaps</h2><p>This is the preserved historical alignment audit, covering its own source periods. It is separate from forecast target coverage.</p><Metrics items={[{label:'Study demand without selected schedule',value:sum(selectedDemand),hint:'Route/date records'},{label:'Study schedule without demand record',value:sum(selectedSupply),hint:'Route/service-date records'},{label:'Outside-cohort demand unmatched',value:sum(demand.filter((x:Row)=>x.scope!=='selected_network')),hint:'Not silently added to the Manhattan cohort'},{label:'Outside-cohort schedule unmatched',value:sum(supply.filter((x:Row)=>x.scope!=='selected_network')),hint:'Full identifiers and dates in the evidence download'}]}/>
   <details><summary>Unmatched study route identifiers, periods and counts</summary><div className="scroll"><table><thead><tr><th>Direction</th><th>Route</th><th>Reason</th><th>Affected dates</th><th>First</th><th>Last</th></tr></thead><tbody>{[...selectedDemand.map((x:Row)=>({...x,direction:'Demand without schedule'})),...selectedSupply.map((x:Row)=>({...x,direction:'Schedule without demand'}))].map((x:Row,i:number)=><tr key={i}><td>{x.direction}</td><td>{x.bus_route}</td><td>{x.reason.replaceAll('_',' ')}</td><td>{x.affected_route_dates}</td><td>{x.first_date}</td><td>{x.last_date}</td></tr>)}</tbody></table></div></details>
   <p className="caption">Zero active service, absent schedule coverage and quality-excluded service comparisons are different states. This table records missing route/date matches, not all comparison exclusions.</p>
  </section>
  <section><h2>Evaluation provenance</h2><ul>{r.limits.map((x:string)=><li key={x}>{x}</li>)}</ul><a className="route-link" href={'/api/evaluation?download=true'+context}>Download evaluation evidence</a><details><summary>Evidence identity, quality sensitivity and source hashes</summary><pre>{JSON.stringify({evidence_id:data.evidence_id,model_version:data.model_version,validation:r.validation,target_quality:r.target_quality,sources:r.sources},null,2)}</pre></details></section>
 </>
}
