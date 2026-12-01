import {useEffect,useState} from 'react';
import type {Row} from './PlanningCards';
export default function CapabilityPanel({context}:{context:string}){
 const[data,S]=useState<Row|null>(null),[error,E]=useState('');
 useEffect(()=>{const c=new AbortController();E('');S(null);fetch('/api/data/capabilities?x=1'+context,{signal:c.signal}).then(async r=>{if(!r.ok)throw Error('Capability register unavailable');S(await r.json())}).catch(e=>{if(e.name!=='AbortError')E(String(e))});return()=>c.abort()},[context]);
 if(error)return <section role="alert">{error}</section>;
 if(!data)return <section>Loading capability register...</section>;
 return <section><h2>Capabilities and evidence boundaries</h2><p>{data.scope.network}. {data.scope.demand_unit}. Timezone: {data.scope.timezone}.</p><div className="scroll"><table><thead><tr><th>Capability</th><th>Status</th><th>Evidence and limits</th></tr></thead><tbody>{data.items.map((x:Row)=><tr key={x.capability}><td>{x.capability}</td><td>{x.status.replaceAll('_',' ')}</td><td>{x.evidence}</td></tr>)}</tbody></table></div><p className="caption">Runtime mode: {data.scope.runtime_mode}. Operational acceptance: {data.scope.operational_acceptance.replaceAll('_',' ')}. Historical data do not imply a live feed.</p></section>
}
