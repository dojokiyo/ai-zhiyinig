const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/../workspace.html','utf8').match(/<script>([\s\S]*)<\/script>/)[1];
const W='10000000-0000-4000-8000-000000000001',OWNER='00000000-0000-4000-8000-000000000001',STAFF='00000000-0000-4000-8000-000000000003',C='20000000-0000-4000-8000-000000000001',T='30000000-0000-4000-8000-000000000001';
class E{constructor(){this.value='';this.textContent='';this.innerHTML='';this.hidden=false;this.disabled=false;this.children=[];this.classList={toggle(){},add(){},remove(){}}}
 replaceChildren(){this.children=[];this.innerHTML='';this.value='';}
 append(o){this.children.push(o);if(this.children.length===1)this.value=o.value}
 querySelectorAll(){return []}
 reset(){}}
const els=new Map(),doc={getElementById(id){if(!els.has(id))els.set(id,new E());return els.get(id)},createElement(){return new E()}};
const $=id=>doc.getElementById(id),calls=[];
let who=OWNER,role='owner',allow=true,failLogin=false,failWrite=false,zeroWrite=false,emptyStats=false;
let people=[{id:C,workspace_id:W,assigned_to:STAFF,display_name:'<测试客户>',source:'其他',tags:'非遗'}],work=[{id:T,workspace_id:W,customer_id:C,content:'确认场次',due_on:'2027-01-01',status:'pending'}];
const resp=(status,body)=>({ok:status>=200&&status<300,status,text:async()=>body===undefined?'':JSON.stringify(body)});
async function fetch(url,o){const p=new URL(url);calls.push({path:p.pathname,method:o.method,auth:o.headers.Authorization||'',body:o.body?JSON.parse(o.body):null,prefer:o.headers.Prefer});
 if(p.pathname==='/auth/v1/token')return failLogin?resp(400,{}):resp(200,{access_token:'fake-test-token',user:{id:who},expires_in:3600});
 if(p.pathname==='/auth/v1/logout')return resp(204);
 if(o.headers.Authorization!=='Bearer fake-test-token')return resp(401,{});
 if(p.pathname.endsWith('/zy_v5_members'))return resp(200,p.searchParams.has('user_id')?(allow?[{workspace_id:W,user_id:who,display_name:'测试身份',role,active:true}]:[]):[{user_id:OWNER,display_name:'店主',role:'owner',active:true},{user_id:STAFF,display_name:'员工',role:'staff',active:true}]);
 if(p.pathname.endsWith('/zy_v5_workspaces'))return resp(200,[{id:W,name:'模拟工作区'}]);
 if(o.method!=='GET'&&failWrite)return resp(403,{});
 if(o.method!=='GET'&&zeroWrite)return resp(200,[]);
 if(p.pathname.endsWith('/zy_v5_customers')){if(o.method==='POST'){const b=JSON.parse(o.body),id='20000000-0000-4000-8000-000000000002';people.push({...b,id});return resp(201,[{...b,id}])}return resp(200,people)}
 if(p.pathname.endsWith('/zy_v5_tasks')){if(o.method==='POST'){const b=JSON.parse(o.body),id='30000000-0000-4000-8000-000000000002';work.push({...b,id});return resp(201,[{...b,id}])}if(o.method==='PATCH'){work[0].status=JSON.parse(o.body).status;return resp(200,[work[0]])}return resp(200,work)}
 if(p.pathname.endsWith('/zy_v5_wecom_snapshots'))return resp(200,emptyStats?[]:[{scope_tag:'same',stat_date:'2027-01-02',captured_at:'2027-01-02T00:00:00Z',customer_total:3,employee_count:2,group_count:1,member_total:4,group_counts:[{alias:'<测试群>',members:4}]},{scope_tag:'same',stat_date:'2027-01-01',captured_at:'2027-01-01T00:00:00Z',customer_total:2,employee_count:2,group_count:1,member_total:3,group_counts:[{alias:'<测试群>',members:3}]},{scope_tag:'different',stat_date:'2026-12-31',captured_at:'2026-12-31T00:00:00Z',customer_total:999,employee_count:2,group_count:1,member_total:3,group_counts:[{alias:'其他',members:3}]}]);
 throw Error('unexpected endpoint')
}
const ctx=vm.createContext({document:doc,fetch,URLSearchParams,AbortSignal,setTimeout:()=>1,clearTimeout(){},console});
vm.runInContext(source,ctx);
const ev={preventDefault(){}},run=x=>vm.runInContext(x,ctx);
let n=0;async function check(name,f){await f();n++;console.log('PASS',name)}async function login(){ $('email').value='sample@test.invalid';$('password').value='sample-not-a-real-password';await $('loginForm').onsubmit(ev) }
(async()=>{
await check('invalid credentials fail closed',async()=>{failLogin=true;await login();assert.equal(run('token'),'');assert.match($('loginMsg').textContent,/登录失败/);assert.equal($('password').value,'');failLogin=false});
await check('authenticated but no active membership is rejected',async()=>{allow=false;await login();assert.equal(run('token'),'');assert.match($('loginMsg').textContent,/未获得工作区权限/);assert($('app').hidden);allow=true});
await check('owner login uses same Auth and loads authorized workspace',async()=>{await login();assert(!$('app').hidden);assert.equal(run('active.workspace_id'),W);assert.equal($('countCustomers').textContent,1);assert.match($('identity').textContent,/店主/);assert.equal($('assignee').children.length,2);assert($('customersList').innerHTML.includes('&lt;测试客户&gt;'))});
await check('customer create includes current workspace, bearer and confirmation',async()=>{$('customerName').value='虚拟客户B';$('assignee').value=STAFF;$('source').value='到店';await $('customerForm').onsubmit(ev);const c=calls.findLast(x=>x.method==='POST'&&x.path.endsWith('zy_v5_customers'));assert.equal(c.body.workspace_id,W);assert.equal(c.auth,'Bearer fake-test-token');assert.equal(c.prefer,'return=representation');assert.equal($('countCustomers').textContent,2)});
await check('task create includes authorized customer',async()=>{$('taskCustomer').value=C;$('taskContent').value='测试任务';$('dueDate').value='2027-01-01';await $('taskForm').onsubmit(ev);assert(calls.some(x=>x.method==='POST'&&x.path.endsWith('zy_v5_tasks')&&x.body.customer_id===C));assert.equal($('countPending').textContent,2)});
await check('toggle task updates then reloads cloud',async()=>{await run('changeTask(tasks[0])');assert.equal(work[0].status,'completed');assert.equal($('countDone').textContent,1)});
await check('403 write reports no permission',async()=>{failWrite=true;await run('changeTask(tasks[0])');assert.match($('appMsg').textContent,/无权/);failWrite=false});
await check('zero-row write does not claim success',async()=>{zeroWrite=true;await run('changeTask(tasks[0])');assert.match($('appMsg').textContent,/未能确认/);zeroWrite=false});
await check('stats owner sees aggregate, historical comparison only within same scope',async()=>{assert(!$('wecomTab').hidden);await run('loadWecomStats()');assert.match($('wecomMetrics').innerHTML,/去重在册客户/);assert.match($('wecomMetrics').innerHTML,/净变化 \+1/);assert(!$('wecomHistory').innerHTML.includes('999'));assert.match($('wecomGroups').innerHTML,/&lt;测试群&gt;/)});
await check('no snapshot is not converted to zeros',async()=>{emptyStats=true;await run('loadWecomStats()');assert.match($('wecomStatus').textContent,/尚无官方同步记录/);assert.equal($('wecomMetrics').innerHTML,'');emptyStats=false});
await check('logout clears data and token',async()=>{run('logout()');assert.equal(run('token'),'');assert($('app').hidden);assert.equal($('customersList').innerHTML,'');assert.equal(run('memberships.length'),0)});
await check('staff UI cannot select another assignee',async()=>{who=STAFF;role='staff';await login();assert.equal($('assignee').children.length,1);assert.equal($('assignee').children[0].value,STAFF);assert.match($('identity').textContent,/员工/);assert($('wecomTab').hidden);const count=calls.length;await run('loadWecomStats()');assert.equal(calls.length,count)});
await check('disabled membership is rejected on refresh',async()=>{allow=false;await run('activate(active.workspace_id)');assert($('app').hidden);assert.equal(run('token'),'');assert.match($('loginMsg').textContent,/权限已停用/)});
assert(!/localStorage|sessionStorage/.test(source));console.log('TOTAL',n,'mocked frontend cases passed; actual PostgreSQL RLS not tested');
})().catch(e=>{console.error(e);process.exit(1)});