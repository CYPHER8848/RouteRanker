"""Pilot timetable checks and append-only review decisions."""
from datetime import date
from heapq import heappop,heappush
from uuid import UUID,uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator
from psycopg.types.json import Jsonb

from backend import service
from backend.db import connection,current_version
from backend.pilot_access import require_role

router = APIRouter()
SCHEMA = """
CREATE TABLE IF NOT EXISTS rr_pilot_plans (
 id uuid PRIMARY KEY, route text NOT NULL, service_date date NOT NULL,
 data_version text NOT NULL REFERENCES rr_dataset_versions(id), actor text NOT NULL,
 payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rr_pilot_decisions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 plan_id uuid NOT NULL REFERENCES rr_pilot_plans(id), actor text NOT NULL,
 decision text NOT NULL CHECK(decision IN ('approved','returned')),
 reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
"""

class TimetableRequest(BaseModel):
    model_config=ConfigDict(extra='forbid',allow_inf_nan=False)
    route: str = Field(min_length=1,max_length=32)
    service_date: date
    scenario_id: UUID | None = None
    first_minute: int = Field(ge=0,lt=1440)
    last_minute: int = Field(ge=0,lt=1440)
    headway_minutes: int = Field(ge=2,le=240)
    outbound_minutes: int = Field(ge=1,le=360)
    inbound_minutes: int = Field(ge=1,le=360)
    terminal_layover_minutes: int = Field(ge=0,le=120)
    origin_layover_minutes: int = Field(ge=0,le=120)
    depot_travel_minutes: int = Field(ge=0,le=180)
    fleet_limit: int = Field(ge=1,le=500)
    driver_limit: int = Field(ge=1,le=500)
    max_duty_minutes: int = Field(ge=60,le=1440)
    max_driving_minutes: int = Field(ge=30,le=1440)
    hourly_cost: float = Field(ge=0,le=10000)
    budget: float = Field(ge=0,le=1_000_000)
    cost_currency: str = Field(default='USD',pattern='^[A-Z]{3}$')

    @model_validator(mode='after')
    def window(self):
        if self.last_minute < self.first_minute:
            raise ValueError('Last start must be on or after first start.')
        return self


def assess_timetable(inputs: TimetableRequest):
    """Allocate identical round trips to available vehicles, then check fixed duties."""
    cycle = inputs.outbound_minutes+inputs.inbound_minutes+inputs.origin_layover_minutes+inputs.terminal_layover_minutes
    available=[]
    duties=[]
    trips=[]
    for departure in range(inputs.first_minute,inputs.last_minute+1,inputs.headway_minutes):
        if available and available[0][0]<=departure:
            _, block=heappop(available)
        else:
            block=len(duties)
            duties.append({'block':block+1,'start':departure-inputs.depot_travel_minutes,'driving_minutes':2*inputs.depot_travel_minutes,'round_trips':0})
        ret=departure+inputs.outbound_minutes+inputs.terminal_layover_minutes
        trips.append({'block':block+1,'outbound_departure':departure,'inbound_departure':ret})
        duties[block]['end']=departure+cycle-inputs.origin_layover_minutes+inputs.depot_travel_minutes
        duties[block]['driving_minutes']+=inputs.outbound_minutes+inputs.inbound_minutes
        duties[block]['round_trips']+=1
        heappush(available,(departure+cycle,block))
    for duty in duties:
        duty['duty_minutes']=duty['end']-duty['start']
        duty['violations']=[]
        if duty['duty_minutes']>inputs.max_duty_minutes:
            duty['violations'].append('Duty duration exceeds limit')
        if duty['driving_minutes']>inputs.max_driving_minutes:
            duty['violations'].append('Driving time exceeds limit')
    cost=round(sum(d['duty_minutes'] for d in duties)*inputs.hourly_cost/60,2)
    issues=[]
    if len(duties)>inputs.fleet_limit: issues.append('Vehicle requirement exceeds the entered fleet limit.')
    if len(duties)>inputs.driver_limit: issues.append('Fixed driver duties exceed the entered driver limit.')
    if any(d['violations'] for d in duties): issues.append('One or more fixed duties exceed entered limits.')
    if cost>inputs.budget: issues.append('Estimated duty cost exceeds the entered budget.')
    return dict(trips=trips,duties=duties,required_vehicles=len(duties),required_drivers=len(duties),
                estimated_cost=cost,issues=issues,feasible_under_entered_limits=not issues,
                assumptions=['One duty per block. Each round trip uses constant directional running times and the entered terminal layovers.',
                             'Depot travel is charged at the start and end of each duty. Cost includes assigned duty minutes.',
                             'Reliefs, break rules, availability by time, actual route geometry, transfer impacts and operational approval require separate checks.'])


class DecisionRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    decision: str = Field(pattern='^(approved|returned)$')
    reason: str = Field(min_length=1,max_length=1000)


@router.post('/api/pilot/timetables',status_code=201)
def create_timetable(inputs: TimetableRequest,request: Request):
    require_role(request,'planner')
    validation=assess_timetable(inputs)
    with connection() as conn:
        version=current_version(conn)
        service.required_route(conn,version,inputs.route)
        scenario=None
        if inputs.scenario_id:
            scenario=conn.execute('SELECT * FROM rr_scenarios WHERE id=%s', (str(inputs.scenario_id),)).fetchone()
            if (not scenario or scenario['route']!=inputs.route or scenario['date']!=inputs.service_date
                    or scenario['data_version']!=version or scenario['session_id'] is not None):
                raise HTTPException(422,'Link a historical scenario for this route, service date and dataset.')
        payload={'inputs':inputs.model_dump(mode='json'),'validation':validation,
                 'linked_scenario':service.json_value(scenario) if scenario else None}
        return conn.execute("""INSERT INTO rr_pilot_plans(id,route,service_date,data_version,actor,payload)
         VALUES (%s,%s,%s,%s,%s,%s) RETURNING *""",
         (uuid4(),inputs.route,inputs.service_date,version,request.state.actor,Jsonb(payload))).fetchone()


@router.get('/api/pilot/timetables')
def timetables(route: str):
    with connection() as conn:
        service.required_route(conn,current_version(conn),route)
        return {'items':conn.execute("""SELECT p.*, d.decision,d.reason,d.reviewer
          FROM rr_pilot_plans p LEFT JOIN LATERAL
          (SELECT decision,reason,actor AS reviewer FROM rr_pilot_decisions WHERE plan_id=p.id ORDER BY id DESC LIMIT 1) d ON true
          WHERE p.route=%s ORDER BY p.created_at DESC LIMIT 20""",(route,)).fetchall()}


@router.post('/api/pilot/timetables/{plan_id}/decision',status_code=201)
def decide(plan_id: str, change: DecisionRequest, request: Request):
    require_role(request,'reviewer')
    try:
        plan_id=UUID(plan_id)
    except ValueError:
        raise HTTPException(404,'Timetable not found') from None
    if not change.reason.strip():
        raise HTTPException(422,'Enter the reason for your decision.')
    with connection() as conn:
        plan=conn.execute('SELECT * FROM rr_pilot_plans WHERE id=%s FOR UPDATE',(plan_id,)).fetchone()
        if not plan:
            raise HTTPException(404,'Timetable not found')
        if plan['actor']==request.state.actor and request.state.actor!='local-demo':
            raise HTTPException(403,'A different user must review the proposal.')
        if change.decision=='approved' and not plan['payload']['validation']['feasible_under_entered_limits']:
            raise HTTPException(409,'Resolve the recorded constraint violations before approval.')
        existing=conn.execute('SELECT 1 FROM rr_pilot_decisions WHERE plan_id=%s',(plan_id,)).fetchone()
        if existing:
            raise HTTPException(409,'This proposal already has a review decision. Save revisions as a new proposal.')
        return conn.execute("""INSERT INTO rr_pilot_decisions(plan_id,actor,decision,reason)
            VALUES (%s,%s,%s,%s) RETURNING *""",
            (plan_id,request.state.actor,change.decision,change.reason.strip())).fetchone()
