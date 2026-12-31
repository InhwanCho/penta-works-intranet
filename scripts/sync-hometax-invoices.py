"""Import monthly Hometax sales and purchases from Barobill on the intranet host."""
import datetime
import json
import re
import subprocess
import uuid
import urllib.request
import xml.etree.ElementTree as ET

def docker(*args, data=None):
    return subprocess.check_output(['docker', *args], input=data, text=True)

config = dict(pair.split('=', 1) for pair in json.loads(docker('inspect','-f','{{json .Config.Env}}','pentaworks-intranet-backend-1')) if '=' in pair)
assert config.get('BAROBILL_ENVIRONMENT','production') == 'production'
corp = config['BAROBILL_CORP_NUM'].replace('-','')
ns = 'http://ws.baroservice.com/'
def fetch(month, kind, group="1"):
    method = 'GetMonthlyTaxInvoice'+kind+'List'
    page = 1
    while True:
        soap = 'http://schemas.xmlsoap.org/soap/envelope/'
        root = ET.Element('{'+soap+'}Envelope')
        op = ET.SubElement(ET.SubElement(root,'{'+soap+'}Body'),method,xmlns=ns)
        fields = dict(CERTKEY=config['BAROBILL_CERT_KEY'],CorpNum=corp,UserID=config['BAROBILL_USER_ID'],TaxType=group,DateType='1',BaseMonth=month,CountPerPage='100',CurrentPage=str(page),OrderDirection='1')
        for k,v in fields.items(): ET.SubElement(op,k).text=v
        request=urllib.request.Request('https://ws.baroservice.com/TI.asmx',ET.tostring(root),{'Content-Type':'text/xml; charset=utf-8','SOAPAction':ns+method})
        with urllib.request.urlopen(request,timeout=40) as response: result=ET.fromstring(response.read())
        current=int(result.findtext('.//{*}CurrentPage'))
        if current!=page: raise ValueError(f'{method} {month} page response {current}')
        for row in result.findall('.//{*}SimpleTaxInvoiceEx'):
            yield {e.tag.split('}')[-1]:e.text or '' for e in row}
        if page>=int(result.findtext('.//{*}MaxPageNum')): break
        page+=1

def sqltext(s):
    return "CONVERT(UNHEX('"+str(s).encode().hex()+"') USING utf8mb4) COLLATE utf8mb4_unicode_ci"

def insert(kind,r):
    key=r['NTSSendKey'].replace('-','').upper()
    if not re.fullmatch('[0-9A-Z]{24}',key): raise ValueError('Invalid approval number')
    approval='-'.join([key[:8],key[8:16],key[16:]])
    date=datetime.datetime.strptime(r['WriteDate'],'%Y%m%d').date().isoformat()
    total,supply,tax=int(r['TotalAmount']),int(r['AmountTotal']),int(r['TaxTotal'] or 0)
    tax_type=int(r['TaxType'])
    if tax_type not in (1,2,3) or supply+tax!=total or (tax_type!=1 and tax):
        raise ValueError('Invalid VAT amount or tax type')
    name=r['ItemName'] or '세금계산서'
    own='Invoicee' if kind=='Purchase' else 'Invoicer'
    assert r[own+'CorpNum'].replace('-','')==corp
    if kind=='Purchase':
        values=[date,r['InvoicerCorpName'],'PURCHASE',name[:460]+' · '+approval,total,tax,approval,tax_type,1,1]
        table='accounting_counterparty_ledger'
        columns='entry_date,counterparty,kind,description,amount,vat,purchase_approval,tax_type,created_by,updated_by'
        field='purchase_approval'
    else:
        def party(prefix):
            num=r[prefix+'CorpNum'].replace('-','')
            if len(num)!=10:return dict(corpNum='',corpName='개인 고객')
            return {k:r[prefix+v] for k,v in [('corpNum','CorpNum'),('corpName','CorpName'),('ceoName','CEOName'),('addr','Addr'),('bizType','BizType'),('bizClass','BizClass'),('email','Email')]}
        customer=party('Invoicee')
        doc=dict(writeDate=date,taxType=int(r['TaxType']),purposeType=int(r['PurposeType']),customer=customer,remark='',items=[dict(name=name,specification='',note='')],historicalAmounts=[dict(supply=supply,tax=tax)])
        req=str(uuid.uuid5(uuid.NAMESPACE_URL,'hometax:'+approval))
        values=[req,'HT'+req.replace('-','')[:22],date,customer['corpName'],customer['corpNum'],json.dumps(party('Invoicer')),json.dumps(doc),supply,tax,total,'ISSUED','hometax','4',approval,1,1]
        table='accounting_tax_invoices'
        columns='request_key,mgt_key,write_date,customer_name,customer_business_no,issuer_json,document_json,supply_amount,tax_amount,total_amount,status,environment,nts_state,nts_key,created_by,updated_by'
        field='nts_key'
    backfill=(f"UPDATE accounting_counterparty_ledger SET tax_type={tax_type} WHERE tax_type IS NULL AND kind='PURCHASE' AND amount={total} AND vat={tax} AND REPLACE(purchase_approval,'-','')={sqltext(key)};" if kind=='Purchase' else '')
    return backfill+f"INSERT INTO {table}({columns}) SELECT "+','.join(map(sqltext,values))+f" WHERE NOT EXISTS(SELECT 1 FROM {table} WHERE REPLACE({field},'-','')={sqltext(key)});"

def main():
    today=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).date()
    for offset in range(4,-1,-1):
        index=today.year*12+today.month-1-offset
        month=f'{index//12:04}{index%12+1:02}'
        for kind in ['Purchase','Sales']:
            # 1 includes zero-rated invoices, 3 returns exempt electronic bills.
            rows=[r for group in ('1','3') for r in fetch(month,kind,group)]
            if not rows:continue
            statements=['START TRANSACTION;','SET @added=0;']
            for r in rows: statements.extend([insert(kind,r),'SET @added=@added+ROW_COUNT();'])
            statements+=['COMMIT;','SELECT @added;']
            added=docker('exec','-i','pentaworks-intranet-db','sh','-c','MYSQL_PWD="$MARIADB_PASSWORD" exec mariadb --default-character-set=utf8mb4 -N -u "$MARIADB_USER" "$MARIADB_DATABASE"',data='\n'.join(statements))
            print(month,kind,'fetched',len(rows),'added',added.strip())

if __name__=='__main__': main()
