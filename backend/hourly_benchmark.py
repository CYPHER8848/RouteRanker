"""Build and serve a fixed chronological route-hour forecasting benchmark."""
from datetime import date
import json
from pathlib import Path
import tempfile

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from threadpoolctl import threadpool_limits
from fastapi import APIRouter,Query
from backend.db import connection,current_version
from backend import service

router=APIRouter()
OUTPUT=Path(__file__).resolve().parents[1]/'data/app/hourly_benchmark'
TEST_START='2026-09-01'
TRAIN_END='2026-08-17'
TEST_END='2026-09-30'
LAGS=(21,28,35,42)


def benchmark(frame):
    frame=frame.copy()
    frame['date']=pd.to_datetime(frame['date'])
    observations=frame.set_index(['route','date','hour'])['boardings']
    for lag in LAGS:
        keys=pd.MultiIndex.from_arrays([frame.route,frame.date-pd.Timedelta(days=lag),frame.hour])
        frame[f'lag{lag}']=observations.reindex(keys).to_numpy()
    columns=[f'lag{lag}' for lag in LAGS]
    frame['baseline']=frame[columns].mean(axis=1).where(frame[columns].count(axis=1)>=2)
    frame['weekday']=frame.date.dt.dayofweek
    train=frame[frame.date.le(TRAIN_END)&frame.baseline.notna()&frame.boardings.notna()]
    targets=frame[frame.date.between(TEST_START,TEST_END)].copy()
    candidate=targets.baseline.notna()
    features=columns+['baseline','weekday','hour']
    if train.empty or not candidate.any():
        raise ValueError('Insufficient released observations for the fixed hourly benchmark.')
    with threadpool_limits(limits=2):
        model=HistGradientBoostingRegressor(max_iter=100,max_leaf_nodes=15,l2_regularization=2,random_state=42)
        model.fit(train[features],train.boardings-train.baseline)
        targets.loc[candidate,'prediction']=np.maximum(0,targets.loc[candidate,'baseline']+model.predict(targets.loc[candidate,features]))
    paired=targets.dropna(subset=['boardings','prediction','baseline']).copy()
    paired['model_abs_error']=(paired.boardings-paired.prediction).abs()
    paired['baseline_abs_error']=(paired.boardings-paired.baseline).abs()
    def scores(g):
        return dict(matched=len(g),model_mae=float(g.model_abs_error.mean()),baseline_mae=float(g.baseline_abs_error.mean()))
    return {
      'evaluation':{**scores(paired),'train_rows':len(train),'targets':len(targets),'train_end':TRAIN_END,
        'test_start':TEST_START,'test_end':TEST_END,'lags':list(LAGS),
        'by_route':{route:scores(g) for route,g in paired.groupby('route')}},
      'observations':json.loads(targets[['route','date','hour','boardings','baseline','prediction','scheduled_departures']].to_json(orient='records',date_format='iso')),
    }


def build():
    with connection() as conn:
        version=current_version(conn)
        rows=conn.execute("""SELECT route,date,hour,boardings,
           CASE WHEN eligible THEN scheduled_departures END AS scheduled_departures
           FROM rr_hourly WHERE data_version=%s AND date BETWEEN '2026-07-01' AND %s
           ORDER BY date,route,hour""",(version,TEST_END)).fetchall()
    result=benchmark(pd.DataFrame(rows))
    result['data_version']=version
    OUTPUT.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w',encoding='utf-8',dir=OUTPUT,delete=False) as f:
        json.dump(result,f,allow_nan=False)
        temp=Path(f.name)
    temp.replace(OUTPUT/'benchmark.json')
    print(json.dumps({key:value for key,value in result['evaluation'].items() if key!='by_route'}))


@router.get('/api/pilot/hourly-benchmark')
def hourly_benchmark(route: str, target_date: date=Query(...)):
    with connection() as conn:
        version=current_version(conn)
        service.required_route(conn,version,route)
    path=OUTPUT/'benchmark.json'
    if not path.is_file():
        return {'status':'unavailable','reason':'Build the benchmark against the installed data version.'}
    result=json.loads(path.read_text(encoding='utf-8'))
    if result['data_version']!=version:
        return {'status':'unavailable','reason':'The benchmark belongs to a different dataset version.'}
    evaluation=result['evaluation']
    profile=[row for row in result['observations'] if row['route']==route and row['date'][:10]==target_date.isoformat()]
    return {'status':'available','data_version':version,'route':route,'target_date':target_date,
            'evaluation':{**{k:v for k,v in evaluation.items() if k!='by_route'},'route':evaluation['by_route'].get(route)},
            'profile':profile}


if __name__=='__main__':
    build()
