"""Real Chromium browser acceptance; all API traffic intercepted, no real accounts."""
from playwright.sync_api import sync_playwright
from pathlib import Path
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse, parse_qs
import os
ROOT=Path(__file__).resolve().parents[1]
W='11111111-1111-4111-8111-111111111111'
W2='22222222-2222-4222-8222-222222222222'
U='33333333-3333-4333-8333-333333333333'
sh=timezone(timedelta(hours=8))
day=datetime.now(timezone.utc).astimezone(sh).date()
def row(offset, customers=123, groups=(10,20), scope='a', workspace=W):
    d=day-timedelta(days=offset)
    cap=datetime(d.year,d.month,d.day,0,0,tzinfo=sh).astimezone(timezone.utc)
    return dict(workspace_id=workspace,stat_date=str(d),captured_at=cap.isoformat(),scope_tag=scope*64,employee_count=2,customer_total=customers,group_count=len(groups),member_total=sum(groups),group_counts=[dict(alias=['组 A','<img src=x onerror=alert(1)>'][i],members=n) for i,n in enumerate(groups)],source='wecom_official')
def contains(locator, value):
    assert value in locator.inner_text(), (value,locator.inner_text())
def fits(page):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'page overflow'
def logged_in(page):
    page.fill('#email','mock@example.test')
    page.fill('#password','synthetic-not-a-real-password')
    page.click('#loginBtn')
    page.wait_for_function("document.querySelector('#appMsg').textContent.includes('已刷新')")
with sync_playwright() as p:
    chrome=os.environ.get('CHROME_PATH')
    browser=p.chromium.launch(**({'executable_path':chrome} if chrome else {}),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True)
    errors=[];external=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    def deny(req): external.append(req.request.url);req.abort()
    page.route('https://**/*',deny);page.route('http://**/*',deny)
    page.goto((ROOT/'wecom-dashboard-demo.html').as_uri())
    contains(page.locator('#wecomMetrics'),'1,268')
    contains(page.locator('#wecomMetrics'),'+26')
    fits(page)
    assert page.locator('.trend-row').count()==7
    page.select_option('#wecomRange','7');assert page.locator('.trend-row').count()==5
    print('PASS 01 mobile 390px render, trend filter, positive daily net')
    page.select_option('#demoMode','gap');contains(page.locator('#wecomWarning'),'缺少上一自然日');contains(page.locator('#wecomMetrics'),'—')
    print('PASS 02 missing yesterday shows unavailable, not zero')
    page.select_option('#demoMode','empty');contains(page.locator('#wecomStatus'),'人数未知');assert not page.locator('#wecomMetrics').inner_text()
    print('PASS 03 blank shows unknown, not false zero')
    page.select_option('#demoMode','normal');page.select_option('#wecomRange','30')
    assert not errors and not external
    page.close()
    desktop=browser.new_page(viewport={'width':1440,'height':1024})
    desktop.route('https://**/*',deny);desktop.route('http://**/*',deny)
    desktop.goto((ROOT/'wecom-dashboard-demo.html').as_uri())
    contains(desktop.locator('#wecomMetrics'),'1,268')
    fits(desktop);assert desktop.locator('#wecomGroups table').is_visible()
    desktop.select_option('#wecomRange','14');assert desktop.locator('.trend-row').count()==6
    assert not external
    print('PASS 04 desktop 1440px layout and 14-day display; zero network')
    desktop.close()
    for viewport,mobile in [({'width':1440,'height':900},False),({'width':390,'height':844},True)]:
        page=browser.new_page(viewport=viewport,is_mobile=mobile,has_touch=mobile)
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        state={'role':'owner','rows':[row(0,123),row(1,125),row(3,111),row(2,999,scope='b')],'calls':0,'status':200,'denied':False}
        def handle(route):
            req=route.request;url=urlparse(req.url);path=url.path
            if url.hostname!='voxjttvkoyltybmganke.supabase.co':
                external.append(req.url);return route.abort()
            cors={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-allow-headers':'*'}
            if req.method=='OPTIONS':return route.fulfill(status=204,headers=cors)
            if path.endswith('/token'):
                assert req.method=='POST';data={'access_token':'synthetic-token','user':{'id':U},'expires_in':3600}
            elif path.endswith('/logout'):data={}
            elif path.endswith('/zy_v5_members'):
                data=[] if state['denied'] else [{'workspace_id':W,'user_id':U,'display_name':'合成测试账号','role':state['role'],'active':True}]
            elif path.endswith('/zy_v5_workspaces'):data=[{'id':W,'name':'虚构工作区'}]
            elif path.endswith('/zy_v5_customers') or path.endswith('/zy_v5_tasks'):data=[]
            elif path.endswith('/zy_v5_wecom_snapshots'):
                state['calls']+=1
                assert req.method=='GET' and parse_qs(url.query)['workspace_id']==['eq.'+W]
                assert req.headers.get('authorization')=='Bearer synthetic-token'
                return route.fulfill(status=state['status'],json=state['rows'],headers=cors)
            else:raise AssertionError(path)
            return route.fulfill(status=200,json=data,headers=cors)
        page.route('https://**/*',handle);page.route('http://**/*',deny)
        page.goto((ROOT/'workspace-v52.html').as_uri())
        fits(page);logged_in(page)
        page.locator('#wecomTab').wait_for(state='visible')
        page.click('#wecomTab');page.locator('#wecomMetrics b').first.wait_for()
        fits(page);contains(page.locator('#wecomMetrics'),'-2')
        contains(page.locator('#wecomGroups'),'<img src=x onerror=alert(1)>')
        assert page.locator('#wecomGroups img').count()==0
        assert '999' not in page.locator('#wecomHistory').inner_text()
        assert state['calls']==1
        print(f'PASS owner layout {viewport["width"]}px, auth header and scoped GET, scope exclusion, escaped aliases')
        state['rows']=[row(0,123,workspace=W2)]
        page.click('#wecomRefresh');page.wait_for_function("document.querySelector('#wecomStatus').textContent.includes('无法读取')")
        assert not page.locator('#wecomMetrics').inner_text()
        print('PASS cross-workspace response rejected and previous metrics cleared')
        state['rows']=[row(0,0,groups=()),row(1,1,groups=())];page.click('#wecomRefresh');page.locator('#wecomMetrics b').first.wait_for()
        assert page.locator('#wecomMetrics b').first.inner_text()=='0'
        print('PASS true zero displayed')
        state['rows']=[row(3,123)];page.click('#wecomRefresh');page.wait_for_function("document.querySelector('#wecomWarning').textContent.includes('36 小时')")
        contains(page.locator('#wecomWarning'),'缺少上一自然日')
        print('PASS stale data and missing previous day warning')
        state['rows']=[];page.click('#wecomRefresh');page.wait_for_function("document.querySelector('#wecomStatus').textContent.includes('人数未知')")
        assert not page.locator('#wecomMetrics').inner_text()
        state['status']=404;page.click('#wecomRefresh');page.wait_for_function("document.querySelector('#wecomStatus').textContent.includes('暂未启用')")
        assert not page.locator('#wecomMetrics').inner_text()
        print('PASS unknown and not-deployed states')
        state['status']=200;state['rows']=[row(0,432)]
        page.click('#wecomRefresh');page.locator('#wecomMetrics b').first.wait_for()
        n=state['calls'];state['role']='staff';page.click('#wecomRefresh');page.locator('#wecomTab').wait_for(state='hidden')
        assert n==state['calls'] and not page.locator('#wecomMetrics').inner_text()
        print('PASS owner-to-staff permission recheck blocks aggregate query')
        page.click('#logout');page.locator('#login').wait_for(state='visible');assert not page.locator('#wecomMetrics').inner_text()
        logged_in(page);assert page.locator('#wecomTab').is_hidden() and state['calls']==n
        fits(page);assert not errors,errors
        print('PASS staff login does not request aggregate; logout clears view')
        page.close()
    assert not external,external
    browser.close()
print('ALL 18 real-browser scenarios passed; API intercepted; no live data, no production RLS claim.')
