import {Download,Table2,RotateCcw} from 'lucide-react';
import {downloadCsv} from './downloadCsv';
import {Sparkles, ChartNoAxesCombined, Eye, SlidersHorizontal} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {CartesianGrid,Line,LineChart,ResponsiveContainer,Legend,Tooltip,XAxis,YAxis} from 'recharts';
import {Metrics,number,type Row} from './PlanningCards';

export default function ForecastLab({route,onScenario}:{route:string;onScenario:(forecast:Row)=>void}) {
  const [displayView,setDisplayView]=useState<'chart'|'table'>('chart');
  const [serviceChange,setServiceChange]=useState(0);
  const [date,setDate]=useState('2026-07-21');
  const [savedResult,setResult]=useState<Row|null>(null);
  const result=savedResult?.target_date===date&&savedResult?.route===route?savedResult:null;
  const [revealed,setRevealed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [evaluation,setEvaluation]=useState<Row[]>([]);
  const request=useRef(0);
  const controller=useRef<AbortController|null>(null);
  const [progress,setProgress]=useState(0);
  const [operation,setOperation]=useState<'forecast'|'evaluation'>('forecast');
  const [evaluationView,setEvaluationView]=useState<'chart'|'table'>('chart');
  useEffect(()=>()=>{request.current++;controller.current?.abort()},[]);
  function cancel() {request.current++;controller.current?.abort();setBusy(false);setError('Calculation cancelled. Completed evaluation dates remain available.');}
  async function fetchForecast(target:string,signal:AbortSignal) {
    const response=await fetch('/api/forecasts',{method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),headers:{'Content-Type':'application/json'},body:JSON.stringify({route,target_date:target})});
    const data=await response.json();
    if(!response.ok)throw Error(typeof data.detail==='string'?data.detail:'Forecast unavailable. Please retry.');
    if(data.target_date!==target||data.route!==route) {
      throw Error('The returned forecast did not match the requested route and date. Please retry.');
    }
    return data;
  }
  useEffect(()=>{request.current++;controller.current?.abort();setProgress(0);setResult(null);setServiceChange(0);setEvaluation([]);setRevealed(false);setBusy(false);setError('')},[route,date]);
  async function generate() {
    const token=++request.current;
    controller.current?.abort();const active=new AbortController();controller.current=active;setOperation('forecast');setProgress(0);
    setBusy(true);setResult(null);setServiceChange(0);setRevealed(false);setError('');
    try {
      const data=await fetchForecast(date,active.signal);
      if(request.current===token)setResult(data);
    } catch(e) {if(request.current===token)setError(String(e))}
    finally {if(request.current===token)setBusy(false)}
  }
  async function evaluate() {
    const token=++request.current;
    controller.current?.abort();const active=new AbortController();controller.current=active;setOperation('evaluation');setProgress(0);
    setBusy(true);setError('');setEvaluation([]);
    try {
      const results:Row[]=[];
      const last=new Date(date+'T12:00:00Z');
      for(let offset=6;offset>=0;offset--) {
        const day=new Date(last);
        day.setUTCDate(day.getUTCDate()-offset);
        const target=day.toISOString().slice(0,10);
        if(target<'2026-06-01')continue;
        if(request.current!==token)return;
        const data=await fetchForecast(target,active.signal);
        if(request.current!==token)return;
        const seasonal:Row[]=data.inputs??[];
        const reference=seasonal.length>=2?seasonal.reduce((sum,item)=>sum+item.rides,0)/seasonal.length:null;
        results.push({date:target,prediction:data.prediction,actual:data.actual,baseline:reference,model_version:data.model_version,available_through:data.available_through,forecast_id:data.id});
        setProgress(results.length);setEvaluation([...results]);if(target===date)setRevealed(true);
      }
      if(request.current===token)setEvaluation(results);
    } catch(e) {if(request.current===token)setError(String(e))}
    finally {if(request.current===token)setBusy(false)}
  }
  const paired=evaluation.filter(item=>item.actual!=null&&item.prediction!=null&&item.baseline!=null);
  const meanError=(key:string)=>paired.length?paired.reduce((sum,item)=>sum+Math.abs(item.actual-item[key]),0)/paired.length:null;
  const expectedDays=date?Math.min(7,Math.max(0,Math.round((Date.parse(date)-Date.parse('2026-06-01'))/86400000)+1)):0;
  const inputs:Row[]=result?.inputs??[];
  const baseline=inputs.length>=2?inputs.reduce((sum,item)=>sum+item.rides,0)/inputs.length:null;
  const actual=revealed?result?.actual:null;
  const chart=[...inputs.map(item=>({date:item.date,observed:item.rides})),{date,prediction:result?.prediction,observed:actual,baseline}];
  return <section className="forecast-lab">
    <span className="forecast-mode">Historical evaluation / Daily boardings</span><h2>Demand forecast workspace · {route}</h2>
    <label>Forecast date<input type="date" min="2026-06-01" max="2026-07-31" value={date} onChange={event=>setDate(event.target.value)}/></label>
    <p className="caption">Choose a target date from June 1 through July 31, 2026, then select Generate forecast. Changing the date clears the previous result.</p>
    <button disabled={busy||date<'2026-06-01'||date>'2026-07-31'} onClick={()=>void generate()}>{busy&&operation==='forecast'?'Calculating…':'Generate forecast'}</button>
    {error&&<p role="alert" className="error">{error}</p>}
    {busy&&<div className="forecast-progress" role="status"><span>{operation==='evaluation'?`Evaluating ${route}: ${progress} of ${expectedDays} dates completed`:`Calculating ${route} for ${date}`}</span>{operation==='evaluation'&&<progress max={expectedDays} value={progress} aria-label="Evaluation progress"/>}<button onClick={cancel}>Cancel calculation</button></div>}
    <button disabled={busy||date<'2026-06-01'||date>'2026-07-31'} onClick={()=>void evaluate()}><ChartNoAxesCombined size={16} aria-hidden="true"/>Evaluate preceding 7 days</button>
    {!result&&!busy&&!evaluation.length&&!error&&<div className="forecast-empty"><Sparkles size={24} aria-hidden="true"/><h3>Start with a date and a question</h3><p>Generate one prediction to inspect its inputs, or evaluate up to seven dates to compare the model with the seasonal baseline.</p><p className="caption">Available targets: June 1 to July 31, 2026. These are retrospective daily predictions. Live positions do not feed this model. Prediction intervals are unavailable.</p></div>}
    {evaluation.length>0&&<section aria-label="Historical forecast evaluation">
      <h3>Historical evaluation / {route}</h3>
      <Metrics items={[{label:'Matched evaluation dates',value:paired.length,hint:evaluation.length+' requested dates'},{label:'Model MAE',value:meanError('prediction')},{label:'Baseline MAE',value:meanError('baseline')}]}/>
      <div className="forecast-result-toolbar"><div className="hour-result-switch" role="group" aria-label="Evaluation display"><button aria-pressed={evaluationView==='chart'} onClick={()=>setEvaluationView('chart')}>Chart</button><button aria-pressed={evaluationView==='table'} onClick={()=>setEvaluationView('table')}><Table2 size={15} aria-hidden="true"/>Table</button></div><button onClick={()=>downloadCsv('forecast-evaluation-'+route+'-'+date+'.csv',[['route','target_date','prediction','observed','seasonal_baseline','model_version','available_through','forecast_id'],...evaluation.map(row=>[route,row.date,row.prediction,row.actual,row.baseline,row.model_version,row.available_through,row.forecast_id])])}><Download size={16} aria-hidden="true"/>Export evaluation CSV</button></div>
      {paired.length>0&&<p className="forecast-verdict">On these {paired.length} matched dates, {meanError('prediction')!<meanError('baseline')!?'the model has lower absolute error':meanError('prediction')!>meanError('baseline')!?'the seasonal baseline has lower absolute error':'model and baseline errors are equal'}. This comparison does not establish future performance.</p>}
      {evaluationView==='table'?<div className="scroll"><table aria-label="Daily forecast evaluation"><thead><tr><th>Date</th><th>Observed</th><th>Model</th><th>Baseline</th><th>Model absolute error</th></tr></thead><tbody>{evaluation.map(row=><tr key={row.date}><td>{row.date}</td><td>{number(row.actual,0)}</td><td>{number(row.prediction,0)}</td><td>{number(row.baseline,0)}</td><td>{number(row.actual!=null&&row.prediction!=null?Math.abs(row.actual-row.prediction):null,0)}</td></tr>)}</tbody></table></div>:<ResponsiveContainer width="100%" height={240}><LineChart data={evaluation}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date" tickFormatter={value=>value.slice(5)}/><YAxis width={55}/><Tooltip/><Legend/>{[['actual','Observed','#087f8c'],['prediction','Model','#7c3aed'],['baseline','Seasonal baseline','#b7791f']].map(([key,label,color])=><Line key={key} dataKey={key} name={label} stroke={color} connectNulls={false}/>)}</LineChart></ResponsiveContainer>}
      <p className="caption">Mean absolute error uses the same dates with available outcomes and both predictions. Each prediction uses its own historical reporting cutoff.</p>
    </section>}
    {result&&<>
      <h3>Forecast for {result.route} on <time dateTime={result.target_date}>{result.target_date}</time></h3>
      <Metrics items={[{label:'Predicted boardings',value:result.prediction},{label:'Seasonal baseline',value:baseline},{label:'Observed boardings',value:actual,hint:revealed?result.actual_status:'Reveal after reviewing the prediction'}]}/>
      <p className="caption">Model · {result.model_version}. History released through {result.available_through}. {result.fallback_reason}</p>
      <div className="forecast-workspace"><div className="forecast-chart-panel"><h3>Historical inputs and target-day forecast</h3>
      <div className="forecast-result-toolbar">
        <div role="group" aria-label="Forecast result display" className="hour-result-switch"><button aria-pressed={displayView==='chart'} onClick={()=>setDisplayView('chart')}>Chart</button><button aria-pressed={displayView==='table'} onClick={()=>setDisplayView('table')}><Table2 size={15} aria-hidden="true"/>Table</button></div>
        <button onClick={()=>downloadCsv('forecast-'+route+'-'+date+'.csv',[
          ['record_type','route','date','boardings','seasonal_baseline','model_version','available_through','forecast_id'],
          ...inputs.map(item=>['released_input',route,item.date,item.rides,null,result.model_version,result.available_through,result.id]),
          ['prediction',route,date,result.prediction,baseline,result.model_version,result.available_through,result.id],
          ...(revealed?[['revealed_outcome',route,date,actual,null,result.model_version,result.available_through,result.id]]:[]),
        ])}><Download size={16} aria-hidden="true"/>Download forecast CSV</button>
      </div>
      {displayView==='table'?<div className="scroll"><table aria-label="Forecast observations and predictions"><thead><tr><th>Date</th><th>Recorded boardings</th><th>Prediction</th><th>Seasonal baseline</th></tr></thead><tbody>{chart.map((item:Row)=><tr key={item.date}><td>{item.date}</td><td>{number(item.observed,0)}</td><td>{number(item.prediction,0)}</td><td>{number(item.baseline,0)}</td></tr>)}</tbody></table></div>:
      <ResponsiveContainer width="100%" height={270}><LineChart data={chart}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date" tickFormatter={value=>value.slice(5)}/><YAxis width={55}/><Tooltip formatter={(value:any)=>number(value,0)}/><Legend/><Line dataKey="observed" name="Observed boardings" stroke="#087f8c" connectNulls={false} dot={{r:5}}/><Line dataKey="prediction" name="Daily prediction" stroke="#7c3aed" dot={{r:7}}/><Line dataKey="baseline" name="Seasonal baseline" stroke="#b7791f" dot={{r:4}}/></LineChart></ResponsiveContainer>}
      <p className="caption">Earlier points show the released seasonal input dates. Forecast and outcome points share the selected target date.</p>
      </div><section className="forecast-service-panel" aria-label="Forecast service planning">
        <h3>Test service frequency</h3>
        <p>{route} / {date}</p>
        <label>Change scheduled departures<input type="range" min="-50" max="50" step="5" value={serviceChange} onChange={e=>setServiceChange(Number(e.target.value))}/></label>
        <button disabled={serviceChange===0} onClick={()=>setServiceChange(0)}><RotateCcw size={16} aria-hidden="true"/>Reset to baseline</button><strong>{serviceChange>0?'+':''}{serviceChange}% departures</strong>
        <Metrics items={[{label:'Baseline departures',value:result.scheduled_trips},{label:'Proposed departures',value:result.scheduled_trips>0?Math.round(result.scheduled_trips*(1+serviceChange/100)):null},{label:'Forecast boardings per proposed departure',value:result.prediction!=null&&result.scheduled_trips>0?result.prediction/Math.round(result.scheduled_trips*(1+serviceChange/100)):null}]}/>
        <p className="caption">Preview holds daily demand fixed. Continue to Scenarios to review assumptions and save the comparison.</p>
        <button disabled={result.prediction==null||!(result.scheduled_trips>0)} onClick={()=>onScenario({...result,proposed_trips:Math.round(result.scheduled_trips*(1+serviceChange/100))})}><SlidersHorizontal size={16} aria-hidden="true"/>Test a service change</button>
      </section></div>
      {!revealed&&<button onClick={()=>setRevealed(true)}><Eye size={16} aria-hidden="true"/>Reveal historical outcome</button>}
      {revealed&&<Metrics items={[{label:'Model absolute error',value:actual!=null&&result.prediction!=null?Math.abs(actual-result.prediction):null},{label:'Baseline absolute error',value:actual!=null&&baseline!=null?Math.abs(actual-baseline):null}]}/>}

      <details><summary>Model inputs and calculation trace</summary>      <section aria-label="Forecast calculation trace">
        <h3>How this forecast was made</h3>
        <ol key={result.id} className="replay-flow">
          <li><span>Released history</span><strong>{inputs.length} observations</strong><small>Available through {result.available_through}</small></li>
          <li><span>Prepare model inputs</span><strong>{route}</strong><small>Target {date}. Matching weekday history and calendar features.</small></li>
          <li><span>Saved model</span><strong>{result.served_algorithm || (result.pipeline_sha256?'Fitted pipeline':'Seasonal reference')}</strong><small>{result.model_version}</small></li>
          <li><span>Daily forecast</span><strong>{number(result.prediction,0)}</strong><small>Estimated boardings for {date}</small></li>
        </ol>
        <p className="caption">The flow traces this saved prediction. The registered pipeline applies its trained transformations and model to the released inputs.</p>
        <div className="scroll"><table aria-label="Released forecast observations"><thead><tr><th>Input date</th><th>Days before target</th><th>Recorded boardings</th></tr></thead><tbody>{inputs.map(item=><tr key={item.date}><td>{item.date}</td><td>{Math.round((Date.parse(date)-Date.parse(item.date))/86400000)}</td><td>{number(item.rides,0)}</td></tr>)}</tbody></table></div>
        {baseline!=null&&result.prediction!=null&&<p>Seasonal mean <strong>{number(baseline,0)}</strong> boardings. Served prediction differs by <strong>{number(result.prediction-baseline,0)}</strong> boardings.</p>}
        {result.fallback_reason&&<p className="notice">{result.fallback_reason}</p>}
      </section>
<h3>Prepared feature values</h3><p>Seasonal inputs are recorded boardings from matching weekdays. Calendar and route features appear below when supplied by the fitted model.</p><table><thead><tr><th>Input date</th><th>Boardings</th></tr></thead><tbody>{inputs.map(item=><tr key={item.date}><td>{item.date}</td><td>{number(item.rides,0)}</td></tr>)}</tbody></table>{result.feature_values&&<pre>{JSON.stringify(result.feature_values,null,2)}</pre>}<p>Issue date · {result.issued_at}</p></details>
    </>}
  </section>;
}
