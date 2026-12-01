import {useEffect,useState} from 'react';

type Report={name:string;source:string;status:string;rows:Record<string,string>[]};
const labels:Record<string,string>={
 month:'Month',period:'Time band',day_type:'MTA day-type code',trip_type:'Trip type',
 wait_assessment:'Trips passing wait assessment (%)',service_delivered:'Service delivered (%)',
 customer_journey_time:'Journey time performance (%)',
 additional_bus_stop_time:'Additional stop time (min)',additional_travel_time:'Additional travel time (min)',
};
const percentages=new Set(['wait_assessment','service_delivered','customer_journey_time']);

export default function PublishedPerformance({route,start,end}:{route:string;start:string;end:string}){
 const [reports,setReports]=useState<Report[]|null>(null);
 const [failed,setFailed]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  setReports(null);setFailed(false);
  const query=new URLSearchParams({start_date:start,end_date:end});
  fetch('/api/routes/'+encodeURIComponent(route)+'/published-performance?'+query,{signal:controller.signal})
   .then(response=>{if(!response.ok)throw new Error();return response.json()})
   .then(data=>{if(!controller.signal.aborted)setReports(data.reports)})
   .catch(()=>{if(!controller.signal.aborted)setFailed(true)});
  return ()=>controller.abort();
 },[route,start,end]);
 return <div>
  <p>Published MTA totals cover whole months that intersect the selected period. Values retain the publisher’s time bands and day types. They provide route-level reliability context.</p>
  {!reports&&!failed&&<p role="status">Loading MTA performance records...</p>}
  {failed&&<p role="alert">Published performance could not be loaded.</p>}
  {reports?.map(report=>{
   const columns=Object.keys(labels).filter(key=>report.rows.some(row=>row[key]!=null));
   return <section key={report.name}><h3>{report.name}</h3>
    {report.rows.length?<div className="scroll"><table aria-label={report.name}><thead><tr>{columns.map(key=><th key={key} scope="col">{labels[key]}</th>)}</tr></thead>
     <tbody>{report.rows.map((row,index)=><tr key={index}>{columns.map(key=><td key={key}>{row[key]==null?'Unavailable':key==='month'?row[key].slice(0,7):percentages.has(key)?(Number(row[key])*100).toFixed(1):key.startsWith('additional_')?Number(row[key]).toFixed(2):row[key]}</td>)}</tr>)}</tbody>
    </table></div>:<p>{report.status==='empty'?'No matching published records.':'Source temporarily unavailable.'}</p>}
    <a href={report.source} target="_blank" rel="noreferrer">Open MTA dataset and definitions</a>
   </section>;
  })}
 </div>;
}
