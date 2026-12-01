import {downloadCsv} from './downloadCsv';
import './compare.css';

const measures = [
  {key: 'mean_daily_rides', label: 'Daily boardings', unit: 'boardings/day'},
  {key: 'mean_daily_trips', label: 'Departures per day', unit: 'scheduled departures/day'},
  {key: 'mean_daily_hours', label: 'Service hours per day', unit: 'scheduled bus-hours/day'},
  {key: 'rides_per_trip', label: 'Boardings per departure', unit: 'boardings/scheduled departure'},
  {key: 'rides_per_hour', label: 'Boardings per service hour', unit: 'boardings/scheduled bus-hour'},
] as const;

type RouteSummary = Record<(typeof measures)[number]['key'], number | null> & {
  route: string;
  name: string;
  schedule_snapshots: string[];
};
type Comparison = {
  items: RouteSummary[];
  context: {
    mode: string;
    day_type: string;
    start_date: string;
    end_date: string;
    common_days: number;
    common_dates: string[];
    available_through: string | null;
    data_version: string;
  };
};
type Selection = {route: string; peer: string; start: string; end: string; result: Comparison | null};

const valueFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
const differenceFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2, signDisplay: 'exceptZero'});

export default function CompareResults({route, peer, start, end, result}: Selection) {
  if (route === peer) {
    return <section className="matched-comparison"><h2>Matched service comparison</h2>
      <p>Choose a different route in Compare with to view a matched comparison.</p></section>;
  }
  if (!result) return null;
  const left = result.items.find(item => item.route === route);
  const right = result.items.find(item => item.route === peer);
  if (!left || !right) return null;
  const {context} = result;
  const days = context.common_days;
  const rows = measures.map(measure => {
    const a = left[measure.key];
    const b = right[measure.key];
    return {...measure, a, b, difference: a == null || b == null ? null : b - a};
  });

  function exportSelection() {
    downloadCsv(`routeranker_compare_${route}_${peer}_${start}_${end}.csv`, [
      ['measure', 'unit', 'first_route', 'first_value', 'second_route', 'second_value',
        'second_minus_first', 'requested_start', 'requested_end', 'effective_start', 'effective_end',
        'day_type', 'matched_date_count', 'matched_dates', 'first_route_schedule_snapshots',
        'second_route_schedule_snapshots', 'mode', 'available_through', 'data_version'],
      ...rows.map(row => [row.key, row.unit, route, row.a, peer, row.b, row.difference,
        start, end, context.start_date, context.end_date, context.day_type, days,
        context.common_dates.join('|'), left!.schedule_snapshots.join('|'), right!.schedule_snapshots.join('|'),
        context.mode, context.available_through, context.data_version]),
    ]);
  }

  return <section className="matched-comparison" aria-labelledby="matched-comparison-heading">
    <div className="comparison-heading">
      <div><h2 id="matched-comparison-heading">Matched service comparison</h2>
        <p>{start} to {end} · {context.day_type === 'All' ? 'All days' : context.day_type}</p></div>
      {days > 0 && <button type="button" onClick={exportSelection}>Download comparison CSV</button>}
    </div>
    {context.available_through && <p>Replay observations released through {context.available_through}.</p>}
    {days === 0 ? <div className="comparison-empty" role="status">
      <h3>No shared eligible dates</h3>
      <p>Choose another period or route pair. Both routes need boarding estimates and eligible scheduled departures and hours on the same date.</p>
    </div> : <>
      <p className="comparison-coverage"><strong>{days} shared {days === 1 ? 'date' : 'dates'}</strong>
        <span>Each route has recorded boardings and eligible scheduled service on every date used below.</span></p>
      <div className="comparison-scroll"><table aria-label="Route comparison on shared eligible dates">
        <thead><tr><th scope="col">Measure</th>
          <th scope="col"><span className="comparison-swatch first" />{route}</th>
          <th scope="col"><span className="comparison-swatch second" />{peer}</th>
          <th scope="col">{peer} − {route}</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.key}>
          <th scope="row">{row.label}<small>{row.unit}</small></th>
          <td>{row.a == null ? 'Unavailable' : valueFormat.format(row.a)}</td>
          <td>{row.b == null ? 'Unavailable' : valueFormat.format(row.b)}</td>
          <td>{row.difference == null ? 'Unavailable' : differenceFormat.format(row.difference)}</td>
        </tr>)}</tbody>
      </table></div>
      <details><summary>Matched dates and schedule sources</summary>
        <p>Boardings per departure and per service hour divide total boardings by total scheduled service over these shared dates.</p>
        <dl><dt>{route} schedule snapshots</dt><dd>{left.schedule_snapshots.join(', ') || 'Unavailable'}</dd>
          <dt>{peer} schedule snapshots</dt><dd>{right.schedule_snapshots.join(', ') || 'Unavailable'}</dd>
          <dt>Data version</dt><dd>{context.data_version}</dd></dl>
        <ul aria-label="Matched dates">{context.common_dates.map(day => <li key={day}>{day}</li>)}</ul>
      </details>
    </>}
  </section>;
}
