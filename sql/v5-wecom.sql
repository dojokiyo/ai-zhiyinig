-- AI智营 V5.2 企业微信聚合快照。只新增表，待企业授权并完成试运行后再执行。
BEGIN;
CREATE TABLE public.zy_v5_wecom_snapshots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES public.zy_v5_workspaces(id),
 stat_date date NOT NULL,
 captured_at timestamptz NOT NULL,
 scope_tag text NOT NULL CHECK (scope_tag ~ '^[0-9a-f]{64}$'),
 employee_count integer NOT NULL CHECK (employee_count BETWEEN 1 AND 100),
 customer_total integer NOT NULL CHECK (customer_total>=0),
 group_count integer NOT NULL CHECK (group_count BETWEEN 0 AND 100),
 member_total integer NOT NULL CHECK (member_total>=0),
 group_counts jsonb NOT NULL CHECK (jsonb_typeof(group_counts)='array' AND jsonb_array_length(group_counts)=group_count),
 source text NOT NULL DEFAULT 'wecom_official' CHECK (source='wecom_official'),
 UNIQUE(workspace_id,stat_date,scope_tag)
);
CREATE INDEX zy_v5_wecom_latest ON public.zy_v5_wecom_snapshots(workspace_id,captured_at DESC);
ALTER TABLE public.zy_v5_wecom_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.zy_v5_wecom_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.zy_v5_wecom_snapshots TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.zy_v5_wecom_snapshots TO service_role;
CREATE POLICY zy_v5_wecom_management_read ON public.zy_v5_wecom_snapshots FOR SELECT TO authenticated
USING (zy_v5_private.member_role(workspace_id) IN ('owner','admin'));
COMMENT ON TABLE public.zy_v5_wecom_snapshots IS '指定范围内聚合统计；不存客户ID、群ID、聊天、电话或成员资料。';
COMMIT;
