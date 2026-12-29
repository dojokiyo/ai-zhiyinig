from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlparse
import os, csv
from openpyxl import Workbook
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
HEAD=['评价时间','评价ID','省份','城市','评价门店','门店美团ID','团购ID','评价团购','平台','评价详情','星级分','口味分','环境分','服务分','评价来源','评价质量','菜品标签','服务标签','环境标签','用户昵称','是否vip','用户等级','回复状态','最新回复内容','最新回复时间','盖楼内容','投诉状态','投诉时间','投诉类型','投诉理由']
def synthetic(id,shop,shopid,platform,stars,body,reply='未回复',day='2026/12/29 11:00',taste='4',env='4',service='4'):
 d={'评价时间':day,'评价ID':id,'评价门店':shop,'门店美团ID':shopid,'平台':platform,'星级分':stars,'评价详情':body,'口味分':taste,'环境分':env,'服务分':service,'回复状态':reply,'用户昵称':'DO_NOT_READ_PRIVATE_TEST','最新回复内容':'DO_NOT_EXPORT_REPLY','用户等级':'TEST_GRADE'}
 return [d.get(k,'') for k in HEAD]
def workbook(path,rows,header=HEAD):
 w=Workbook();s=w.active;s.append(header)
 for r in rows:
  s.append(r)
  if header==HEAD:
   c=s.cell(s.max_row,HEAD.index('评价门店')+1)
   if isinstance(c.value,str) and c.value.startswith('='):c.data_type='s' # synthetic literal formula-like value, not a workbook formula
 w.save(path)
def fits(page):
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
def do_import(page,path,success=True):
 page.locator('#file').set_input_files(str(path));page.click('#import')
 expect(page.locator('#status')).to_contain_text('导入完成' if success else '导入失败')
def txt(page,id):return page.locator('#'+id).inner_text()
with TemporaryDirectory() as td:
 td=Path(td)
 shop='=虚构门店<script>alert(1)</script>'
 a=td/'first.xlsx';b=td/'second.xlsx';bad=td/'bad.xlsx';formula=td/'formula.xlsx'
 workbook(a,[synthetic('DEMO001',shop,'101','点评','2','上菜慢，等了一个小时，私人文本 DO_NOT_EXPORT_BODY',service='2'),synthetic('DEMO002','虚构B店','102','美团','1.5','味道难吃，卫生差',env='2'),synthetic('DEMO003','虚构B店','102','美团','5','味道好','已回复'),synthetic('DEMO004','虚构B店','102','点评','不详','文字'),synthetic('DEMO001',shop,'101','点评','2','上菜慢，等了一个小时，私人文本 DO_NOT_EXPORT_BODY',service='2')])
 workbook(b,[synthetic('DEMO001',shop,'101','点评','2','等待太久','已回复',service='2'),synthetic('DEMO005','虚构B店','102','美团','3','收费不合理')])
 workbook(bad,[['demo']],header=['没有正确表头'])
 rr=synthetic('DEMO006','虚构B店','102','美团','3','投诉');rr[HEAD.index('评价详情')]='=1+1';workbook(formula,[rr])
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=os.environ['CHROME_PATH'],args=['--no-sandbox'])
  for width in [1440,390]:
   page=browser.new_page(viewport={'width':width,'height':850},accept_downloads=True)
   external=[];errors=[]
   page.on('pageerror',lambda e:errors.append(str(e)))
   def deny(route):external.append(route.request.url);route.abort()
   page.route('https://**/*',deny);page.route('http://**/*',deny)
   page.on('dialog',lambda d:d.accept())
   page.goto((ROOT/'reviews-v53.html').as_uri());fits(page);assert page.locator('#dash').is_hidden()
   page.click('#demo');expect(page.locator('#scope')).to_contain_text('虚构样例');assert txt(page,'count')=='4';fits(page)
   print(f'PASS {width}px initial state and fake demo')
   do_import(page,a);assert txt(page,'count')=='3' and txt(page,'negative')=='2'
   expect(page.locator('#status')).to_contain_text('跳过格式无效 1 条');expect(page.locator('#status')).to_contain_text('重复记录更新 1 条')
   assert 'DO_NOT_READ_PRIVATE_TEST' not in page.locator('body').inner_text() and 'DO_NOT_EXPORT_BODY' not in page.locator('body').inner_text()
   assert page.locator('#reviews script').count()==0
   print('PASS actual 30-column XLSX, validation, dedup, text not rendered')
   do_import(page,b);assert txt(page,'count')=='4' and txt(page,'negative')=='3';expect(page.locator('#status')).to_contain_text('新增 1 条')
   assert txt(page,'unreplied')=='2'
   print('PASS overlapping dedup updates reply status and retains prior rows')
   page.select_option('#platform','大众点评');assert txt(page,'count')=='1';page.select_option('#platform','')
   page.select_option('#shop',shop);assert txt(page,'count')=='1';fits(page)
   expect(page.locator('#categories')).to_contain_text('等待与出餐')
   page.get_by_role('button',name='建整改任务').click()
   assert txt(page,'openTasks')=='1';expect(page.locator('#tasks')).to_contain_text('前厅／厨房主管')
   with page.expect_download() as event:page.click('#export')
   download=event.value;path=td/f'export-{width}.csv';download.save_as(path)
   content=path.read_text(encoding='utf-8-sig');assert 'DO_NOT_' not in content and 'DEMO001' not in content and '评价详情' not in content
   assert "'=虚构门店" in content
   print('PASS filters, rule-based classification, task and formula-safe data-minimized CSV')
   page.locator('#tasks select').select_option('已完成');assert txt(page,'openTasks')=='0'
   do_import(page,bad,False);assert txt(page,'count')=='1'
   do_import(page,formula,False);assert txt(page,'count')=='1'
   print('PASS task completion and invalid-file rollback')
   page.click('#clear');assert page.locator('#dash').is_hidden()
   assert not external,external;assert not errors,errors
   print('PASS explicit clear, no network and zero JS errors')
   page.close()
  # Confirm owner-only discoverability of local page in the separate V5.3 preview; not real auth.
  W='11111111-1111-4111-8111-111111111111';U='22222222-2222-4222-8222-222222222222'
  for role in ['owner','staff']:
   page=browser.new_page();external=[]
   def mock(r):
    req=r.request;u=urlparse(req.url)
    if u.hostname!='voxjttvkoyltybmganke.supabase.co':return deny(r)
    cors={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'*'}
    if req.method=='OPTIONS':return r.fulfill(status=204,headers=cors)
    if u.path.endswith('/token'):data={'access_token':'synthetic-test','user':{'id':U},'expires_in':3600}
    elif u.path.endswith('zy_v5_members'):data=[{'workspace_id':W,'user_id':U,'display_name':'虚构员工','role':role,'active':True}]
    elif u.path.endswith('zy_v5_workspaces'):data=[{'id':W,'name':'虚构工作区'}]
    elif u.path.endswith('zy_v5_customers') or u.path.endswith('zy_v5_tasks'):data=[]
    else:raise AssertionError(u.path)
    return r.fulfill(status=200,headers=cors,json=data)
   page.route('https://**/*',mock);page.route('http://**/*',deny);page.goto((ROOT/'workspace-v53.html').as_uri());page.fill('#email','synthetic@example.test');page.fill('#password','synthetic-password-only');page.click('#loginBtn')
   expect(page.locator('#appMsg')).to_contain_text('已刷新')
   assert page.locator('#reviewLink').is_visible()==(role=='owner')
   assert not external
   print('PASS V5.3 preview discovery',role)
   page.close()
  browser.close()
print('ALL 14 V5.3 real-browser checks passed; synthetic XLSX only; offline app no external connections.')
