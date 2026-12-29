from pathlib import Path
from tempfile import TemporaryDirectory
from openpyxl import Workbook
from playwright.sync_api import sync_playwright, expect
import os,json
ROOT=Path(__file__).resolve().parents[1]
SOURCE=(ROOT/'reviews-three-store.html').read_text()
HEAD=['评价时间','评价ID','评价门店','门店美团ID','平台','评价详情','星级分','口味分','环境分','服务分','回复状态']
stores=[{'key':'101','name':'虚构品牌 A（原始店A）','label':'测试A店'},{'key':'102','name':'虚构品牌 B（原始店B）','label':'测试B店'},{'key':'103','name':'虚构品牌 C（原始店C）','label':'测试C店'}]
def record(s,id,stars,cats,reply='未回复'):
 return dict(key=json.dumps(['美团',s['key'],id],ensure_ascii=False,separators=(',',':')),id=id,shop=s['name'],shopKey=s['key'],platform='美团',date='2026-12-28',stars=stars,dimensions={},reply=reply,categories=cats,flag='')
records=[record(stores[0],'SYNTH-A1',2,['等待与出餐']),record(stores[0],'SYNTH-A2',5,[],'已回复'),record(stores[1],'SYNTH-B1',1,['菜品口味与品质']),record(stores[1],'SYNTH-B2',3,['服务态度']),record(stores[1],'SYNTH-B3',5,[],'已回复'),record(stores[2],'SYNTH-C1',4,[],'已回复')]
def row(s,id,stars,body,reply):
 return ['2026/12/28 10:30',id,s['name'],s['key'],'美团',body,str(stars),'4','4','4',reply]
def workbook(p,rows):
 w=Workbook();s=w.active;s.append(HEAD)
 for r in rows:s.append(r)
 w.save(p)
def t(page,id):return page.locator('#'+id).inner_text()
def click_store(page,label):
 page.locator('#storeTabs').get_by_role('button',name=label,exact=False).click()
 expect(page.locator('#activeStore')).to_have_text(label)
def assert_store(page,label,total,low,task):
 assert t(page,'activeStore')==label
 assert t(page,'count')==str(total) and t(page,'negative')==str(low) and t(page,'openTasks')==str(task),(label,t(page,'count'),t(page,'negative'),t(page,'openTasks'))
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
def import_file(page,p,good=True):
 page.locator('#file').set_input_files(str(p));page.click('#import')
 expect(page.locator('#status')).to_contain_text('导入完成' if good else '导入失败')
with TemporaryDirectory() as td:
 td=Path(td);seeded=td/'synthetic-seeded.html'
 seed=json.dumps({'stores':stores,'records':records},ensure_ascii=False,separators=(',',':')).replace('<','\\u003c').replace('>','\\u003e').replace('&','\\u0026')
 assert 'const PRIVATE_SEED=null;' in SOURCE
 seeded.write_text(SOURCE.replace('const PRIVATE_SEED=null;','const PRIVATE_SEED='+seed+';'))
 overlap=td/'overlap.xlsx';unknown=td/'unknown.xlsx'
 workbook(overlap,[row(stores[0],'SYNTH-A1',2,'等待太久','已回复'),row(stores[0],'SYNTH-A3',3,'菜品太咸','未回复')])
 workbook(unknown,[row(dict(key='999',name='虚构未配置门店'),'SYNTH-X',2,'等待太久','未回复')])
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=os.environ['CHROME_PATH'],args=['--no-sandbox'])
  for width in [1440,390]:
   page=browser.new_page(viewport={'width':width,'height':850},accept_downloads=True)
   external=[];errors=[]
   page.on('pageerror',lambda e:errors.append(str(e)))
   def block(r):external.append(r.request.url);r.abort()
   page.route('https://**/*',block);page.route('http://**/*',block)
   page.on('dialog',lambda d:d.accept())
   page.goto(seeded.as_uri());expect(page.locator('#storeTabs button')).to_have_count(3)
   assert_store(page,'测试A店',2,1,0)
   click_store(page,'测试B店');assert_store(page,'测试B店',3,2,0)
   assert 'SYNTH-A1' not in t(page,'reviews')
   click_store(page,'测试C店');assert_store(page,'测试C店',1,0,0)
   print(f'PASS {width}px three preloaded buttons and separate metrics')
   click_store(page,'测试A店');page.get_by_role('button',name='建整改任务').click();assert_store(page,'测试A店',2,1,1)
   expect(page.locator('#tasks')).to_contain_text('测试A店')
   click_store(page,'测试B店');assert_store(page,'测试B店',3,2,0);assert '测试A店' not in t(page,'tasks')
   page.get_by_role('button',name='建整改任务').first.click();assert_store(page,'测试B店',3,2,1)
   with page.expect_download() as event:page.click('#export')
   csv=td/f'task-{width}.csv';event.value.save_as(csv);data=csv.read_text(encoding='utf-8-sig')
   assert '测试B店' in data and '测试A店' not in data and 'SYNTH-' not in data
   page.locator('#tasks select').select_option('已完成');assert_store(page,'测试B店',3,2,0)
   click_store(page,'测试A店');assert_store(page,'测试A店',2,1,1)
   print('PASS tasks persist separately across tabs and CSV limited to selected store')
   import_file(page,overlap);expect(page.locator('#status')).to_contain_text('新增 1 条')
   assert_store(page,'测试A店',3,2,1);assert t(page,'unreplied')=='1'
   click_store(page,'测试B店');assert_store(page,'测试B店',3,2,0)
   print('PASS repeated import adds correct store only and updates same review')
   import_file(page,unknown,False);expect(page.locator('#storeTabs button')).to_have_count(3);assert_store(page,'测试B店',3,2,0)
   print('PASS unknown store import rejected transactionally')
   page.click('#restoreSeed');assert_store(page,'测试B店',3,2,0)
   click_store(page,'测试A店');assert_store(page,'测试A店',2,1,0)
   page.click('#clear');assert page.locator('#dash').is_hidden();page.click('#restoreSeed');expect(page.locator('#storeTabs button')).to_have_count(3)
   assert not external and not errors,(external,errors)
   print('PASS restore snapshot and no external traffic')
   page.close()
  page=browser.new_page();page.route('https://**/*',block);page.route('http://**/*',block);page.goto((ROOT/'reviews-three-store.html').as_uri());assert page.locator('#dash').is_hidden()
  page.click('#demo');expect(page.locator('#storeTabs button')).to_have_count(3)
  print('PASS generic no-data source and three synthetic demo stores')
  browser.close()
print('ALL 11 real browser checks passed. Only synthetic seed and XLSX were used.')
