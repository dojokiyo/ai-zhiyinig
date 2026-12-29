-- AI智营 V5.1：独立商家工作台权限基础（开发预览）
-- 一次性迁移；仅新增 zy_v5_* 对象。既有 admins/activities/registrations/customers/follow_ups 不改动。
-- 请先在测试项目验证；生产环境应用前做备份并核对当前 schema。
BEGIN;

CREATE SCHEMA zy_v5_private;
REVOKE ALL ON SCHEMA zy_v5_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA zy_v5_private TO authenticated;

CREATE TABLE public.zy_v5_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.zy_v5_members (
  workspace_id uuid NOT NULL REFERENCES public.zy_v5_workspaces(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 60),
  role text NOT NULL CHECK (role IN ('owner','admin','staff')),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY(workspace_id,user_id)
);
CREATE INDEX zy_v5_members_user ON public.zy_v5_members(user_id, workspace_id) WHERE active;
CREATE TABLE public.zy_v5_customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.zy_v5_workspaces(id),
  assigned_to uuid NOT NULL,
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 80),
  source text NOT NULL DEFAULT '其他' CHECK (length(btrim(source)) BETWEEN 1 AND 40),
  tags text NOT NULL DEFAULT '' CHECK (length(tags)<=200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,id),
  FOREIGN KEY(workspace_id,assigned_to) REFERENCES public.zy_v5_members(workspace_id,user_id)
);
CREATE INDEX zy_v5_customers_owner ON public.zy_v5_customers(workspace_id,assigned_to);
CREATE TABLE public.zy_v5_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 200),
  due_on date NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,customer_id) REFERENCES public.zy_v5_customers(workspace_id,id)
);
CREATE INDEX zy_v5_tasks_customer ON public.zy_v5_tasks(workspace_id,customer_id);
CREATE INDEX zy_v5_tasks_due ON public.zy_v5_tasks(workspace_id,status,due_on);

-- 私有 schema 中的 helper；固定 search_path、仅按当前已认证用户判断。
-- 由 postgres/迁移所有者创建，成员查询不递归进入自己的 RLS 策略。
CREATE FUNCTION zy_v5_private.member_role(w uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT m.role FROM public.zy_v5_members m
      WHERE m.workspace_id=w AND m.user_id=(SELECT auth.uid()) AND m.active $$;
CREATE FUNCTION zy_v5_private.can_assign(w uuid,u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT coalesce(
      (zy_v5_private.member_role(w) IN ('owner','admin') OR
       (zy_v5_private.member_role(w)='staff' AND u=(SELECT auth.uid())))
      AND EXISTS(SELECT 1 FROM public.zy_v5_members m
                 WHERE m.workspace_id=w AND m.user_id=u AND m.active),false) $$;
REVOKE ALL ON FUNCTION zy_v5_private.member_role(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION zy_v5_private.can_assign(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION zy_v5_private.member_role(uuid),
  zy_v5_private.can_assign(uuid,uuid) TO authenticated;

ALTER TABLE public.zy_v5_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zy_v5_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zy_v5_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zy_v5_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.zy_v5_workspaces, public.zy_v5_members,
  public.zy_v5_customers, public.zy_v5_tasks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.zy_v5_workspaces, public.zy_v5_members,
  public.zy_v5_customers, public.zy_v5_tasks TO authenticated;
-- 不允许客户端修改租户、主键、建档时间、成员权限或删除数据。
GRANT INSERT(workspace_id,assigned_to,display_name,source,tags),
 UPDATE(assigned_to,display_name,source,tags) ON public.zy_v5_customers TO authenticated;
GRANT INSERT(workspace_id,customer_id,content,due_on,status),
 UPDATE(content,due_on,status) ON public.zy_v5_tasks TO authenticated;

CREATE POLICY zy_v5_workspace_read ON public.zy_v5_workspaces FOR SELECT TO authenticated
USING (zy_v5_private.member_role(id) IS NOT NULL);
CREATE POLICY zy_v5_members_read ON public.zy_v5_members FOR SELECT TO authenticated
USING (zy_v5_private.member_role(workspace_id) IN ('owner','admin')
       OR (active AND user_id=(SELECT auth.uid()) AND zy_v5_private.member_role(workspace_id) IS NOT NULL));
CREATE POLICY zy_v5_customer_read ON public.zy_v5_customers FOR SELECT TO authenticated
USING (zy_v5_private.member_role(workspace_id) IN ('owner','admin')
       OR (zy_v5_private.member_role(workspace_id)='staff' AND assigned_to=(SELECT auth.uid())));
CREATE POLICY zy_v5_customer_insert ON public.zy_v5_customers FOR INSERT TO authenticated
WITH CHECK (zy_v5_private.can_assign(workspace_id,assigned_to));
CREATE POLICY zy_v5_customer_update ON public.zy_v5_customers FOR UPDATE TO authenticated
USING (zy_v5_private.member_role(workspace_id) IN ('owner','admin')
       OR (zy_v5_private.member_role(workspace_id)='staff' AND assigned_to=(SELECT auth.uid())))
WITH CHECK (zy_v5_private.can_assign(workspace_id,assigned_to));

-- 任务继承对应客户的访问范围；客户表的 RLS 在子查询中仍生效。
CREATE POLICY zy_v5_tasks_read ON public.zy_v5_tasks FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.zy_v5_customers c
  WHERE c.workspace_id=zy_v5_tasks.workspace_id AND c.id=zy_v5_tasks.customer_id));
CREATE POLICY zy_v5_tasks_insert ON public.zy_v5_tasks FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM public.zy_v5_customers c
  WHERE c.workspace_id=zy_v5_tasks.workspace_id AND c.id=zy_v5_tasks.customer_id));
CREATE POLICY zy_v5_tasks_update ON public.zy_v5_tasks FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM public.zy_v5_customers c
  WHERE c.workspace_id=zy_v5_tasks.workspace_id AND c.id=zy_v5_tasks.customer_id))
WITH CHECK (EXISTS (SELECT 1 FROM public.zy_v5_customers c
  WHERE c.workspace_id=zy_v5_tasks.workspace_id AND c.id=zy_v5_tasks.customer_id));

-- 只复用既有、唯一的已启用 owner 账号作为试点商家所有者；歧义则整笔回滚。
-- 不自动赋予其他老管理员账号新 CRM 权限，不复制客户、报名或跟进资料。
DO $$
DECLARE old_owner uuid; old_name text; wid uuid;
BEGIN
 IF (SELECT count(*) FROM public.admins WHERE active AND role='owner') <> 1 THEN
   RAISE EXCEPTION 'V5.1 bootstrap requires exactly one active legacy owner; review manually';
 END IF;
 SELECT id,display_name INTO STRICT old_owner,old_name FROM public.admins WHERE active AND role='owner';
 INSERT INTO public.zy_v5_workspaces(name) VALUES ('南珍茶楼 · 测试工作区') RETURNING id INTO wid;
 INSERT INTO public.zy_v5_members(workspace_id,user_id,display_name,role)
 VALUES (wid,old_owner,old_name,'owner');
END $$;

COMMIT;
-- 只检查新对象的安全属性，不读取任何客户数据。
SELECT tablename, rowsecurity FROM pg_tables
 WHERE schemaname='public' AND tablename IN
 ('zy_v5_workspaces','zy_v5_members','zy_v5_customers','zy_v5_tasks') ORDER BY tablename;
