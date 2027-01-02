"""Account-level US East (Virginia) context, not a resource-level invoice."""
from datetime import date
from decimal import Decimal
import json
import subprocess
import sys

start, end = map(date.fromisoformat, sys.argv[1:])
if not 0 < (end-start).days <= 31:
    sys.exit('Use a positive interval of up to 31 days (exclusive end date)')
usage_types = ['BoxUsage:t3.large', 'EBS:VolumeUsage.gp3', 'USE1-PublicIPv4:InUseAddress']
data = json.loads(subprocess.check_output([
    'aws','ce','get-cost-and-usage','--region','us-east-1','--output','json',
    '--time-period',f'Start={start},End={end}','--granularity','DAILY',
    '--metrics','UnblendedCost','--group-by','Type=DIMENSION,Key=RECORD_TYPE',
    'Type=DIMENSION,Key=USAGE_TYPE','--filter',json.dumps({'Dimensions':{
        'Key':'USAGE_TYPE','Values':usage_types}})]))
for day in data['ResultsByTime']:
    for resource in usage_types:
        fees = {g['Keys'][0]:Decimal(g['Metrics']['UnblendedCost']['Amount'])
                for g in day['Groups'] if g['Keys'][1] == resource}
        if fees:
            print(json.dumps(dict(day=day['TimePeriod']['Start'],estimated=day['Estimated'],
                account_usage_type=resource, gross_usd=str(fees.get('Usage',0)),
                credits_usd=str(fees.get('Credit',0)),net_usd=str(sum(fees.values())))))
