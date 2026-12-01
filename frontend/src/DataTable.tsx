import {useMemo,useState} from 'react';
import {ArrowDown,ArrowUp,Download,Search} from 'lucide-react';
import {downloadCsv} from './downloadCsv';
import type {Row} from './PlanningCards';

export default function DataTable({rows,onRoute}:{rows:Row[];onRoute?:(route:string)=>void}) {
 const [query,setQuery]=useState('');
 const [sort,setSort]=useState<{key:string;ascending:boolean}|null>(null);
 const [page,setPage]=useState(0);
 const keys=Object.keys(rows[0]??{}).filter(k=>!['geometry','paths'].includes(k));
 const preferred=['rank','route','name','value','eligible','date','rides','scheduled_trips','scheduled_hours','group_id'];
 const compact=preferred.filter(k=>keys.includes(k)).slice(0,5);
 const columns=keys.includes('rank')&&keys.includes('reason')
  ? ['rank','route','value','observed_days','matched_days','reason'].filter(key=>keys.includes(key))
  : compact.length?compact:keys.slice(0,4);
 const filtered=useMemo(()=>{
  const term=query.trim().toLowerCase();
  const items=rows.filter(row=>!term||Object.entries(row).some(([key,value])=>!['geometry','paths'].includes(key)&&value!=null&&String(typeof value==='object'?JSON.stringify(value):value).toLowerCase().includes(term)));
  if(sort)items.sort((a,b)=>{
   const av=a[sort.key],bv=b[sort.key];
   if(av==null)return bv==null?0:1;
   if(bv==null)return -1;
   const order=typeof av==='number'&&typeof bv==='number'?av-bv:String(av).localeCompare(String(bv),undefined,{numeric:true});
   return sort.ascending?order:-order;
  });
  return items;
 },[rows,query,sort]);
 const pages=Math.max(1,Math.ceil(filtered.length/25));
 const current=Math.min(page,pages-1);
 const visible=filtered.slice(current*25,(current+1)*25);
 const cell=(value:unknown)=>value==null?'Unavailable':typeof value==='object'?JSON.stringify(value):typeof value==='number'?value.toLocaleString(undefined,{maximumFractionDigits:2}):String(value);
 const render=(cols:string[])=> <div className="scroll" tabIndex={0} aria-label="Scrollable data table"><table><thead><tr>{cols.map(k=><th key={k} aria-sort={sort?.key===k?(sort.ascending?'ascending':'descending'):'none'}><button className="table-sort" onClick={()=>{setSort({key:k,ascending:sort?.key===k?!sort.ascending:true});setPage(0)}}>{k.replaceAll('_',' ')}{sort?.key===k&&(sort.ascending?<ArrowUp size={14}/>:<ArrowDown size={14}/>)}</button></th>)}</tr></thead><tbody>{visible.map((r,i)=><tr key={i}>{cols.map(k=><td key={k}>{k==='route'&&onRoute?<button className="route-link" onClick={()=>onRoute(r[k])}>{r[k]}</button>:cell(r[k])}</td>)}</tr>)}</tbody></table></div>;
 if(!rows.length)return <p role="status">No eligible records for this selection. Try another route or period.</p>;
 return <div className="data-explorer">
  <div className="data-toolbar"><label><Search size={16} aria-hidden="true"/><input aria-label="Search table records" placeholder="Search records" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
  <button disabled={!filtered.length} onClick={()=>downloadCsv('route-records.csv',[keys,...filtered.map(row=>keys.map(key=>row[key]==null?null:typeof row[key]==='number'?row[key]:typeof row[key]==='object'?JSON.stringify(row[key]):String(row[key])))])}><Download size={16} aria-hidden="true"/>Export filtered rows</button></div>
  <p className="caption" role="status">{filtered.length.toLocaleString()} of {rows.length.toLocaleString()} records{query?' match your search':''}. Export includes all matching rows and provenance fields.</p>
  {filtered.length?render(columns):<p>No matching records. <button onClick={()=>setQuery('')}>Clear search</button></p>}
  {keys.length>columns.length&&filtered.length>0&&<details><summary>All fields and provenance ({keys.length} columns)</summary>{render(keys)}</details>}
  <div className="data-pagination"><button disabled={current===0} onClick={()=>setPage(current-1)}>Previous</button><span>Page {current+1} of {pages}</span><button disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next</button></div>
 </div>;
}
