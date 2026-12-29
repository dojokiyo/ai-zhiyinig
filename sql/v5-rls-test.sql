-- V5.1 权限验证脚本：仅在隔离的测试数据库运行！不要在当前真实项目运行。
-- 前置：v5-workspace.sql 已执行成功。测试角色与客户均为虚构，事务最终 ROLLBACK。
BEGIN;
INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('00000000-0000-4000-8000-000000000001','authenticated','authenticated','zy-owner@test.invalid',now(),now()),
('00000000-0000-4000-8000-000000000002','authenticated','authenticated','zy-admin@test.invalid',now(),now()),
('00000000-0000-4000-8000-000000000003','authenticated','authenticated','zy-staff@test.invalid',now(),now()),
('00000000-0000-4000-8000-000000000004','authenticated','authenticated','zy-other@test.invalid',now(),now()),
('00000000-0000-4000-8000-000000000005','authenticated','authenticated','zy-disabled@test.invalid',now(),now());
INSERT INTO public.zy_v5_workspaces(id,name) VALUES
('10000000-0000-4000-8000-000000000001','测试商家 A'),
('10000000-0000-4000-8000-000000000002','测试商家 B');
INSERT INTO public.zy_v5_members(workspace_id,user_id,display_name,role,active) VALUES
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','店主','owner',true),
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','管理员','admin',true),
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','员工','staff',true),
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','另一员工','staff',true),
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000005','停用账号','staff',false),
('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000004','商家B店主','owner',true);
INSERT INTO public.zy_v5_customers(id,workspace_id,assigned_to,display_name) VALUES
('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','A 自己的客户'),
('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','A 同事的客户'),
('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000004','B 客户');
INSERT INTO public.zy_v5_tasks(workspace_id,customer_id,content,due_on) VALUES
('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','我的待办',current_date),
('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','同事待办',current_date),
('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003','其他商家待办',current_date);

SET LOCAL ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM count(*) FROM public.zy_v5_customers;
  RAISE EXCEPTION 'FAIL: anon can read';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.zy_v5_customers)<>2 THEN RAISE EXCEPTION 'FAIL: owner tenant isolation';END IF;
 IF (SELECT count(*) FROM public.zy_v5_tasks)<>2 THEN RAISE EXCEPTION 'FAIL: owner task isolation';END IF;
 IF (SELECT count(*) FROM public.zy_v5_workspaces)<>1 THEN RAISE EXCEPTION 'FAIL: owner workspace isolation';END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.zy_v5_customers)<>2 THEN RAISE EXCEPTION 'FAIL: admin tenant isolation';END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
DO $$ DECLARE n integer;BEGIN
 IF (SELECT count(*) FROM public.zy_v5_customers)<>1 THEN RAISE EXCEPTION 'FAIL: staff customer read';END IF;
 IF (SELECT count(*) FROM public.zy_v5_tasks)<>1 THEN RAISE EXCEPTION 'FAIL: staff task read';END IF;
 IF (SELECT count(*) FROM public.zy_v5_members)<>1 THEN RAISE EXCEPTION 'FAIL: staff member read';END IF;
 UPDATE public.zy_v5_customers SET display_name='非法修改'
 WHERE id='20000000-0000-4000-8000-000000000002';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>0 THEN RAISE EXCEPTION 'FAIL: staff can update another staff customer';END IF;
 BEGIN
 UPDATE public.zy_v5_customers SET assigned_to='00000000-0000-4000-8000-000000000004'
 WHERE id='20000000-0000-4000-8000-000000000001';
 RAISE EXCEPTION 'FAIL: staff reassignment';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 INSERT INTO public.zy_v5_customers(workspace_id,assigned_to,display_name)
 VALUES('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000004','非法跨店写入');
 RAISE EXCEPTION 'FAIL: cross-tenant insert';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 INSERT INTO public.zy_v5_tasks(workspace_id,customer_id,content,due_on)
 VALUES('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','非法任务',current_date);
 RAISE EXCEPTION 'FAIL: staff inserts task on another customer';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 UPDATE public.zy_v5_members SET role='owner' WHERE user_id=(SELECT auth.uid());
 RAISE EXCEPTION 'FAIL: self privilege escalation';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 INSERT INTO public.zy_v5_customers(workspace_id,assigned_to,display_name)
 VALUES('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','合法测试客户');
 UPDATE public.zy_v5_tasks SET status='completed' WHERE customer_id='20000000-0000-4000-8000-000000000001';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'FAIL: staff cannot update own task';END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000005',true);
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000005","role":"authenticated"}',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.zy_v5_customers)<>0 OR
    (SELECT count(*) FROM public.zy_v5_tasks)<>0 OR
    (SELECT count(*) FROM public.zy_v5_workspaces)<>0 THEN
 RAISE EXCEPTION 'FAIL: disabled account can read';END IF;
END $$;
RESET ROLE;
SELECT 'V5.1 RLS tests passed; synthetic changes rolled back' AS result;
ROLLBACK;
