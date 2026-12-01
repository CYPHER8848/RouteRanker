import {CartesianGrid, Legend, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis} from 'recharts';
import type {Row} from './PlanningCards';

const colors = ['#1e40af', '#087f8c', '#b45309', '#7e22ce', '#be123c'];

export default function RouteGroupChart({rows, onRoute}: {rows: Row[]; onRoute: (route: string) => void}) {
  const points = rows.filter(row => typeof row.group_id === 'string' &&
    Number.isFinite(row.mean_weekday_service_hours) && Number.isFinite(row.mean_weekday_boardings));
  const groups = [...new Set(points.map(row => String(row.group_id)))].sort();
  if (!points.length) return <p>No route profiles are available for this selection.</p>;

  return <section aria-label="KMeans cluster scatter chart">
    <h2>Route clustering by weekday demand and scheduled service</h2>
    <p>Each dot is a route, coloured by its KMeans cluster. The chart shows two of the five route profile features. Select a dot to review that route.</p>
    <ResponsiveContainer width="100%" height={350}>
      <ScatterChart margin={{top: 12, right: 16, bottom: 16, left: 16}}>
        <CartesianGrid strokeDasharray="3 3"/>
        <XAxis type="number" dataKey="mean_weekday_service_hours" name="Scheduled bus-hours" label={{value:'Mean weekday scheduled bus-hours', position:'insideBottom', offset:-10}}/>
        <YAxis type="number" dataKey="mean_weekday_boardings" name="Boardings" width={72}/>
        <Tooltip content={({active, payload}) => {
          const row = payload?.[0]?.payload;
          return active && row ? <div className="notice"><strong>{row.route} / {row.group_id}</strong><br/>{Math.round(row.mean_weekday_boardings).toLocaleString()} boardings<br/>{row.mean_weekday_service_hours.toFixed(1)} scheduled bus-hours</div> : null;
        }}/>
        <Legend verticalAlign="top"/>
        {groups.map((group, index) => <Scatter key={group} name={'Cluster '+group}
          data={points.filter(row => row.group_id === group)} fill={colors[index % colors.length]}
          onClick={point => { if (typeof point.payload?.route === 'string') onRoute(point.payload.route); }}/>)}
      </ScatterChart>
    </ResponsiveContainer>
  </section>;
}
