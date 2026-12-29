-- Only a disposable local PostgreSQL instance in GitHub Actions.
-- NO Supabase connection, no real data, no credentials, no production schema.
\set ON_ERROR_STOP on
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
CREATE TABLE public.admins(id uuid PRIMARY KEY REFERENCES auth.users(id),display_name text,role text,active boolean);
INSERT INTO auth.users VALUES ('00000000-0000-4000-8000-000000000010');
INSERT INTO public.admins VALUES ('00000000-0000-4000-8000-000000000010','模拟种子用户','owner',true);
\ir ../sql/v5-workspace.sql
\ir ../sql/v5-wecom.sql
BEGIN;
INSERT INTO auth.users VALUES
('00000000-0000-4000-8000-000000000001'),
('00000000-0000-4000-8000-000000000002'),
('00000000-0000-4000-8000-000000000003'),
('00000000-0000-4000-8000-000000000004'),
('00000000-0000-4000-8000-000000000005');
INSERT INTO public.zy_v5_workspaces(id,name) VALUES
('10000000-0000-4000-8000-000000000001','模拟商家 A'),
('10000000-0000-4000-8000-000000000002','模拟商家 B');
INSERT INTO public.zy_v5_members(workspace_id,user_id,display_name,role,active) VALUES
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','模拟店主','owner',true),
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','模拟管理员','admin',true),
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','模拟员工','staff',true),
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','模拟停用店主','owner',false),
('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000005','另一店店主','owner',true);
INSERT INTO zy_v5_wecom_snapshots(workspace_id,stat_date,captured_at,scope_tag,employee_count,customer_total,group_count,member_total,group_counts)
VALUES
('10000000-0000-4000-8000-000000000001','2026-12-28','2026-12-28 00:00:00+00',repeat('a',64),2,100,1,8,'[{"alias":"模拟群","members":8}]'),
('10000000-0000-4000-8000-000000000001','2026-12-29','2026-12-29 00:00:00+00',repeat('a',64),2,101,1,9,'[{"alias":"模拟群","members":9}]'),
('10000000-0000-4000-8000-000000000002','2026-12-29','2026-12-29 00:00:00+00',repeat('b',64),1,987,1,20,'[{"alias":"模拟另一群","members":20}]');
SET LOCAL ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM count(*) FROM public.zy_v5_wecom_snapshots; RAISE EXCEPTION 'FAIL anonymous read succeeded';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS 01 anonymous cannot read'; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM zy_v5_wecom_snapshots)<>2 OR EXISTS(SELECT 1 FROM zy_v5_wecom_snapshots WHERE workspace_id='10000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'FAIL owner cross-workspace read';END IF;
 RAISE NOTICE 'PASS 02 owner sees only own workspace';
 BEGIN UPDATE zy_v5_wecom_snapshots SET customer_total=999; RAISE EXCEPTION 'FAIL owner update succeeded';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS 03 owner cannot update'; END;
 BEGIN DELETE FROM zy_v5_wecom_snapshots; RAISE EXCEPTION 'FAIL owner delete succeeded';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS 04 owner cannot delete'; END;
 BEGIN INSERT INTO zy_v5_wecom_snapshots(workspace_id,stat_date,captured_at,scope_tag,employee_count,customer_total,group_count,member_total,group_counts)
 VALUES('10000000-0000-4000-8000-000000000001',current_date,now(),repeat('a',64),1,0,0,0,'[]'); RAISE EXCEPTION 'FAIL owner insert succeeded';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS 05 owner cannot insert'; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM zy_v5_wecom_snapshots)<>2 OR EXISTS(SELECT 1 FROM zy_v5_wecom_snapshots WHERE workspace_id='10000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'FAIL admin cross-workspace read';END IF;
 RAISE NOTICE 'PASS 06 admin sees only own workspace';
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM zy_v5_wecom_snapshots)<>0 THEN RAISE EXCEPTION 'FAIL staff can read';END IF;
 RAISE NOTICE 'PASS 07 staff direct database read returns no rows';
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000004',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM zy_v5_wecom_snapshots)<>0 THEN RAISE EXCEPTION 'FAIL disabled owner can read';END IF;
 RAISE NOTICE 'PASS 08 disabled owner cannot read';
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000005',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM zy_v5_wecom_snapshots)<>1 OR (SELECT min(customer_total) FROM zy_v5_wecom_snapshots)<>987 THEN RAISE EXCEPTION 'FAIL another workspace isolation';END IF;
 RAISE NOTICE 'PASS 09 other owner sees only own rows';
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
INSERT INTO zy_v5_wecom_snapshots(workspace_id,stat_date,captured_at,scope_tag,employee_count,customer_total,group_count,member_total,group_counts)
VALUES('10000000-0000-4000-8000-000000000001','2026-12-29','2026-12-29 00:01:00+00',repeat('a',64),2,102,1,9,'[{"alias":"模拟群","members":9}]')
ON CONFLICT(workspace_id,stat_date,scope_tag) DO UPDATE SET customer_total=excluded.customer_total,captured_at=excluded.captured_at;
DO $$ BEGIN
 IF (SELECT count(*) FROM zy_v5_wecom_snapshots)<>3 OR (SELECT customer_total FROM zy_v5_wecom_snapshots WHERE workspace_id='10000000-0000-4000-8000-000000000001' AND stat_date='2026-12-29')<>102 THEN RAISE EXCEPTION 'FAIL service idempotent upsert';END IF;
 RAISE NOTICE 'PASS 10 authorized service aggregate upsert is idempotent';
 BEGIN DELETE FROM zy_v5_wecom_snapshots; RAISE EXCEPTION 'FAIL service database delete privilege';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS 11 service role table delete denied'; END;
END $$;
RESET ROLE;
SELECT 'ALL 11 isolated PostgreSQL checks passed; fixture transaction rolled back. Production Supabase NOT tested.' AS result;
ROLLBACK;
