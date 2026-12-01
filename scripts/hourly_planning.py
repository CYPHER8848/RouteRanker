"""Export reproducible hourly planning profiles without changing source observations."""
from pathlib import Path
import sys,json,hashlib
import pandas as pd
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from backend.hourly import profile
folder=ROOT/'data/processed/new_york/hourly_planning';source=ROOT/'data/processed/new_york/matched_hourly_features.csv'
def main():
 catalog=json.loads((ROOT/'documentation/dashboard_data_manifest.json').read_text())['tables']['hourly'];digest=hashlib.sha256(source.read_bytes()).hexdigest()
 if digest!=catalog['sha256']:raise ValueError('Hourly source fingerprint mismatch')
 x=pd.read_csv(source,low_memory=False,dtype={'bus_route':'string'});folder.mkdir(parents=True,exist_ok=True)
 x=x.rename(columns={'payment_date':'date','analysis_boardings':'boardings','scheduled_service_hours':'scheduled_hours','comparison_eligible':'eligible'})
 products={k:[] for k in ['profile','day_type_profiles','heatmap','service_balance','summary']}
 columns=['date','hour','boardings','scheduled_departures','scheduled_hours','eligible','source_snapshot','prior_source_snapshot']
 for route,g in x.groupby('bus_route'):
  records=g[columns].rename(columns={'source_snapshot':'schedule_snapshot','prior_source_snapshot':'prior_snapshot'}).to_dict('records')
  report=profile(records,5)
  for key in products:
   values=[report[key]] if key=='summary' else report[key]
   products[key].extend([{'route':route,**r} for r in values])
 for key,rows in products.items():pd.DataFrame(rows).to_csv(folder/(key+'.csv'),index=False)
 manifest={'source_sha256':digest,'source_rows':len(x),'routes':int(x.bus_route.nunique()),'period':[str(x.date.min()),str(x.date.max())],'minimum_dates_per_hour':5,'units':'Published route-hour boarding estimates and clock-hour scheduled passenger-trip service hours','status':'descriptive_analysis_not_hourly_forecasting_or_occupancy','products':{key:{'rows':len(rows),'sha256':hashlib.sha256((folder/(key+'.csv')).read_bytes()).hexdigest()} for key,rows in products.items()}}
 (folder/'manifest.json').write_text(json.dumps(manifest,indent=2));print(json.dumps(manifest,indent=2))
if __name__=='__main__':main()
