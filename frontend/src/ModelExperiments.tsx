import {Bar,BarChart,CartesianGrid,Legend,ResponsiveContainer,ReferenceLine,Tooltip,XAxis,YAxis} from 'recharts';

const experiments = [
 {name:'Frozen Random Forest',dates:'June–July 2026',count:2501,model:501.37,baseline:514.03,decision:'Served for historical comparison'},
 {name:'Random Forest with schedule features',dates:'June–July 2026',count:2281,model:644.21,baseline:524.77,decision:'Seasonal baseline had lower error'},
 {name:'Direct boosted model',dates:'3 August–27 September 2026',count:2255,model:615.06,baseline:630.78,decision:'Historical test gain'},
 {name:'Maturity-aware boosted model',dates:'7–27 September 2026',count:861,model:903.44,baseline:1008.43,decision:'Historical test gain'},
 {name:'Preserved October forecast',dates:'5–11 October 2026',count:287,model:1038.44,baseline:682.40,decision:'Seasonal baseline had lower error'},
 {name:'Anchored blend',dates:'13 October–23 November 2025',count:1722,model:437.20,baseline:430.75,decision:'Seasonal baseline had lower error'},
 {name:'Direct boosted model',dates:'1–4 and 12–21 October 2026',count:574,model:597.56,baseline:669.34,decision:'Historical test gain on additional October dates'},
];
const chartLabels = ['Frozen RF', 'RF + schedule', 'Direct boost ? Aug?Sep', 'Maturity-aware boost',
 'Preserved Oct forecast', 'Anchored blend', 'Direct boost ? Oct'];
const experimentChart = experiments.map((row,index)=>({
 ...row, label:chartLabels[index], improvement:(row.baseline-row.model)/row.baseline*100,
}));
const intervals = [
 {name:'September 2026 · symmetric',nominal:80,observed:45.53},
 {name:'September 2026 · symmetric',nominal:90,observed:62.83},
 {name:'Earlier replay · symmetric',nominal:80,observed:94.08},
 {name:'Earlier replay · symmetric',nominal:90,observed:97.04},
 {name:'Earlier replay · asymmetric',nominal:80,observed:88.44},
 {name:'Earlier replay · asymmetric',nominal:90,observed:94.83},
];
export default function ModelExperiments(){
 return <section aria-labelledby="model-experiments-heading">
  <h2 id="model-experiments-heading">Model experiments</h2>
  <p>Each row compares a candidate with the seasonal baseline on the same route and date targets. Experiments use different periods and reporting rules. MAE is mean absolute error in boardings per route per day. Lower is better.</p>
  <h3>Candidate versus seasonal baseline</h3>
  <ResponsiveContainer width="100%" height={330}>
   <BarChart data={experimentChart} margin={{left:8,right:8}}>
    <CartesianGrid vertical={false}/><XAxis dataKey="label" interval={0} angle={-24} textAnchor="end" height={84} tick={{fontSize:11}}/>
    <YAxis/><Tooltip labelFormatter={(_,points)=>points[0] ? points[0].payload.name+' ? '+points[0].payload.dates+' ? '+points[0].payload.count.toLocaleString()+' targets' : ''}
     formatter={(value:number)=>value.toFixed(2)}/><Legend verticalAlign="top"/>
    <Bar dataKey="model" name="Candidate MAE" fill="#1e40af" isAnimationActive={false}/>
    <Bar dataKey="baseline" name="Seasonal baseline MAE" fill="#94a3b8" isAnimationActive={false}/>
   </BarChart>
  </ResponsiveContainer>
  <h3>Change relative to each experiment?s baseline</h3>
  <p className="caption">Positive percentages indicate lower error. Compare each candidate with its own baseline because test periods and samples differ.</p>
  <ResponsiveContainer width="100%" height={290}>
   <BarChart data={experimentChart} margin={{left:8,right:8}}>
    <CartesianGrid vertical={false}/><XAxis dataKey="label" hide/><YAxis unit="%"/><ReferenceLine y={0} stroke="#334155"/>
    <Tooltip formatter={(value:number)=>value.toFixed(2)+'%'}/>
    <Bar dataKey="improvement" name="MAE improvement" fill="#3b82f6" isAnimationActive={false}/>
   </BarChart>
  </ResponsiveContainer>
  <div className="scroll"><table><thead><tr>{['Candidate','Dates','Matched targets','Candidate MAE','Baseline MAE','MAE improvement','Finding'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{experiments.map(row=><tr key={row.name+row.dates}>
   <th scope="row">{row.name}</th><td>{row.dates}</td><td>{row.count.toLocaleString()}</td><td>{row.model.toFixed(2)}</td><td>{row.baseline.toFixed(2)}</td><td>{((row.baseline-row.model)/row.baseline*100).toFixed(2)}%</td><td>{row.decision}</td>
  </tr>)}</tbody></table></div>
  <p className="caption">On the schedule-feature sample, demand-only Random Forest MAE was 649.98. Adding schedule features reduced its error to 644.21. The seasonal baseline scored 524.77.</p>
  <details><summary>Prediction interval coverage</summary>
   <p>Coverage is the share of observations inside the predicted range. September intervals missed more observations than their target allowed.</p>
   <ResponsiveContainer width="100%" height={230}><BarChart data={intervals}><CartesianGrid vertical={false}/><XAxis dataKey="nominal" tickFormatter={value=>value+'%'}/><YAxis domain={[0,100]} tickFormatter={value=>value+'%'}/><Tooltip labelFormatter={(_,points)=>points[0]?.payload.name??''} formatter={value=>value+'%'}/><Legend/><Bar dataKey="nominal" name="Intended coverage" fill="#7896a4"/><Bar dataKey="observed" name="Observed coverage" fill="#087f8c"/></BarChart></ResponsiveContainer>
   <div className="scroll"><table><thead><tr><th scope="col">Experiment</th><th scope="col">Intended</th><th scope="col">Observed</th></tr></thead><tbody>{intervals.map(row=><tr key={row.name+row.nominal}><th scope="row">{row.name}</th><td>{row.nominal}%</td><td>{row.observed.toFixed(2)}%</td></tr>)}</tbody></table></div>
  </details>
  <h3>Operational readiness</h3>
  <p>The app serves the frozen Random Forest for historical comparison. The seasonal mean remains the research reference. Operational acceptance requires prospective evaluation, and served forecasts currently show point estimates.</p>
 </section>;
}
