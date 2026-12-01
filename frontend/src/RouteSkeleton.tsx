export function MapSkeleton({workspace=false}:{workspace?:boolean}){
 return <section className="map-panel" role="status" aria-label="Loading route map">
  <div className="route-skeleton skeleton-heading" aria-hidden="true"/>
  <div className="route-skeleton" style={{height:workspace?'var(--workspace-map-height, 300px)':420}} aria-hidden="true"/>
 </section>;
}

export function RouteListSkeleton(){
 return <div role="status" aria-label="Loading routes">
  {[0,1,2].map(index=><div key={index} className="route-skeleton skeleton-route" aria-hidden="true"/>)}
 </div>;
}

export function WorkspaceSkeleton({label = 'Loading workspace'}:{label?:string}){
 return <section className="workspace-skeleton" role="status" aria-label={label}>
  <div className="route-skeleton skeleton-heading" aria-hidden="true"/>
  <div className="workspace-skeleton-tiles" aria-hidden="true">
   {[0,1,2].map(index=><div key={index} className="route-skeleton"/>)}
  </div>
  <div className="route-skeleton workspace-skeleton-body" aria-hidden="true"/>
 </section>;
}
