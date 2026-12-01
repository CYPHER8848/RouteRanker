"""Read-only deployment and live data coverage for the planning pilot."""
from fastapi import APIRouter,Request
from backend.db import connection,current_version

router=APIRouter()


@router.get('/api/pilot/status')
def status(request: Request):
    with connection() as conn:
        version=current_version(conn)
        feeds=conn.execute("""
          WITH recent AS (
            SELECT route,status,collected_at,payload FROM rr_live_samples
            WHERE collected_at>=now()-interval '24 hours'
          ), vehicle AS (
            SELECT route,v FROM recent CROSS JOIN LATERAL jsonb_array_elements(payload->'vehicles') v
            WHERE status IN ('available','clock_skew')
          ), coverage AS (
            SELECT route,count(*) AS vehicle_reports,
              count(*) FILTER(WHERE v->>'trip_ref' IS NOT NULL AND v->>'stop_ref' IS NOT NULL) AS trip_stop_refs,
              count(*) FILTER(WHERE v->>'estimated_passengers' IS NOT NULL AND v->>'estimated_capacity' IS NOT NULL) AS capacity_reports
            FROM vehicle GROUP BY route
          )
          SELECT r.route,max(s.collected_at) AS last_collection,
            max(s.collected_at) FILTER(WHERE s.status IN ('available','clock_skew','empty')) AS last_usable,
            count(*) FILTER(WHERE s.status='clock_skew') AS clock_flags,
            count(s.route) AS samples,
            coalesce(c.vehicle_reports,0) AS vehicle_reports,
            coalesce(c.trip_stop_refs,0) AS trip_stop_refs,
            coalesce(c.capacity_reports,0) AS capacity_reports
          FROM rr_routes r LEFT JOIN recent s USING(route) LEFT JOIN coverage c USING(route)
          WHERE r.data_version=%s
          GROUP BY r.route,c.vehicle_reports,c.trip_stop_refs,c.capacity_reports
          ORDER BY r.route
        """,(version,)).fetchall()
        return {'role':request.state.role,'data_version':version,'routes':feeds}
