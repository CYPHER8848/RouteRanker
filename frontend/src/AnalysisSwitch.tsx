import {useId,useState,type ReactNode} from 'react';

export default function AnalysisSwitch({label,panels}:{label:string;panels:{label:string;content:ReactNode}[]}){
 const id=useId();
 const [selected,select]=useState(0);
 const [visited,setVisited]=useState([0]);
 return <section className="analysis-switch" aria-label={label}>
  <div className="analysis-switch-controls" role="tablist" aria-label={label+' views'}>
   {panels.map((panel,index)=><button key={panel.label} id={id+'-tab-'+index} type="button" role="tab"
    aria-selected={selected===index} aria-pressed={selected===index} tabIndex={selected===index?0:-1}
    aria-controls={id+'-'+index}
    onKeyDown={event=>{
      const next=event.key==='ArrowRight'?(index+1)%panels.length:event.key==='ArrowLeft'?(index+panels.length-1)%panels.length:event.key==='Home'?0:event.key==='End'?panels.length-1:null;
      if(next===null)return;
      event.preventDefault();select(next);setVisited(previous=>previous.includes(next)?previous:[...previous,next]);
      document.getElementById(id+'-tab-'+next)?.focus();
    }}
    onClick={()=>{select(index);setVisited(previous=>previous.includes(index)?previous:[...previous,index])}}>{panel.label}</button>)}
  </div>
  {panels.map((panel,index)=><div key={panel.label} id={id+'-'+index} role="tabpanel" aria-labelledby={id+'-tab-'+index} tabIndex={0} hidden={selected!==index}>
   {visited.includes(index)&&panel.content}
  </div>)}
 </section>;
}
