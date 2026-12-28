BEGIN;
CREATE OR REPLACE FUNCTION public.zy_mobile_review(p_id uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
 a public.activities%ROWTYPE;
 r public.registrations%ROWTYPE;
 used integer;
 actor uuid := auth.uid();
BEGIN
 IF NOT EXISTS (SELECT FROM public.admins WHERE id=actor AND active AND role='owner') THEN
  RAISE EXCEPTION '仅限店主';
 END IF;
 IF p_action IS NULL OR p_action NOT IN ('list','approved','rejected') THEN
  RAISE EXCEPTION '无效操作';
 END IF;
 SELECT * INTO STRICT a FROM public.activities
 WHERE title='南珍非遗手作体验活动' AND activity_date=DATE '2027-01-01'
 AND status='draft' FOR UPDATE;
 IF p_action <> 'list' THEN
  SELECT t.* INTO STRICT r FROM public.registrations t
  JOIN public.customers c ON c.id=t.customer_id
  WHERE t.id=p_id AND t.activity_id=a.id AND t.status='pending'
    AND (c.phone,c.wechat_id) IN (('DEMO-NANZHEN-001','DEMO_WECHAT_001'),('DEMO-NANZHEN-002','DEMO_WECHAT_002'))
    AND t.special_requests='仅为系统测试，授权时间为模拟数据'
  FOR UPDATE OF t;
  IF p_action='approved' AND r.child_count + (
    SELECT coalesce(sum(child_count),0) FROM public.registrations
    WHERE activity_id=a.id AND status='approved'
  ) > a.capacity THEN RAISE EXCEPTION '剩余名额不足'; END IF;
  UPDATE public.registrations SET status=p_action, reviewed_at=now() WHERE id=r.id;
  INSERT INTO public.review_logs(registration_id,reviewer_id,decision)
  VALUES(r.id,actor,p_action);
 END IF;
 SELECT coalesce(sum(child_count),0) INTO used FROM public.registrations
 WHERE activity_id=a.id AND status='approved';
 RETURN jsonb_build_object('remaining',a.capacity-used,'items',coalesce((
  SELECT jsonb_agg(jsonb_build_object('name',c.name,'id',t.id,'kids',t.child_count,
   'adults',t.adult_count,'source',t.source,'status',t.status) ORDER BY t.created_at DESC)
  FROM public.registrations t JOIN public.customers c ON c.id=t.customer_id
  WHERE t.activity_id=a.id AND (c.phone,c.wechat_id) IN (('DEMO-NANZHEN-001','DEMO_WECHAT_001'),('DEMO-NANZHEN-002','DEMO_WECHAT_002'))
  AND t.special_requests='仅为系统测试，授权时间为模拟数据'
 ),'[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.zy_mobile_review(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.zy_mobile_review(uuid,text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.zy_trial_pass (
 activity_id uuid PRIMARY KEY REFERENCES public.activities(id),
 pass_hash bytea NOT NULL,
 expires_at timestamptz NOT NULL,
 registration_id uuid REFERENCES public.registrations(id)
);
ALTER TABLE public.zy_trial_pass ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.zy_trial_pass FROM public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.zy_trial_invite()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE aid uuid; code uuid:=gen_random_uuid();
BEGIN
 IF NOT EXISTS(SELECT FROM public.admins WHERE id=auth.uid() AND active AND role='owner')
 THEN RAISE EXCEPTION '仅限店主'; END IF;
 SELECT id INTO STRICT aid FROM public.activities WHERE title='南珍非遗手作体验活动'
 AND activity_date=date '2027-01-01' AND status='draft' FOR UPDATE;
 IF EXISTS(SELECT FROM public.registrations r JOIN public.customers c ON r.customer_id=c.id
 WHERE r.activity_id=aid AND c.phone='DEMO-NANZHEN-002' AND r.status IN ('pending','approved'))
 THEN RAISE EXCEPTION '已有有效报名'; END IF;
 INSERT INTO public.zy_trial_pass VALUES(aid,sha256(uuid_send(code)),now()+interval '30 minutes',null)
 ON CONFLICT(activity_id) DO UPDATE SET pass_hash=excluded.pass_hash,expires_at=excluded.expires_at,registration_id=null;
 RETURN code;
END;
$$;
REVOKE ALL ON FUNCTION public.zy_trial_invite() FROM public,anon;
GRANT EXECUTE ON FUNCTION public.zy_trial_invite() TO authenticated;

CREATE OR REPLACE FUNCTION public.zy_trial_apply(p_code uuid,p_kids integer,p_adults integer,p_source text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE a public.activities%rowtype; pass public.zy_trial_pass%rowtype; cid uuid; rid uuid; seats int; state text;
BEGIN
 SELECT x.* INTO STRICT a FROM public.activities x JOIN public.zy_trial_pass i ON i.activity_id=x.id
 WHERE x.status='draft' AND i.pass_hash=sha256(uuid_send(p_code)) FOR UPDATE OF x;
 SELECT * INTO STRICT pass FROM public.zy_trial_pass WHERE activity_id=a.id
 AND pass_hash=sha256(uuid_send(p_code)) AND expires_at>clock_timestamp() FOR UPDATE;
 SELECT a.capacity-coalesce(sum(child_count),0) INTO seats FROM public.registrations WHERE activity_id=a.id AND status='approved';
 rid:=pass.registration_id;
 IF rid IS NULL AND p_kids IS NOT NULL THEN
  IF p_kids NOT BETWEEN 1 AND seats OR p_adults IS NULL OR p_adults NOT BETWEEN 1 AND 2
   OR p_source IS NULL OR p_source NOT IN ('小红书','微信','抖音','到店') THEN RAISE EXCEPTION '请检查人数或来源'; END IF;
  INSERT INTO public.customers(name,phone,wechat_id,source,tags)
  VALUES('小林家长（模拟）','DEMO-NANZHEN-002','DEMO_WECHAT_002',p_source,ARRAY['模拟客户'])
  ON CONFLICT(phone) DO NOTHING;
  SELECT id INTO STRICT cid FROM public.customers WHERE phone='DEMO-NANZHEN-002' AND wechat_id='DEMO_WECHAT_002' AND name='小林家长（模拟）';
  INSERT INTO public.registrations(activity_id,customer_id,child_count,adult_count,source,age_group,privacy_consent_at,special_requests,status)
  VALUES(a.id,cid,p_kids,p_adults,p_source,'5-12岁',now(),'仅为系统测试，授权时间为模拟数据','pending') RETURNING id INTO rid;
  UPDATE public.zy_trial_pass SET registration_id=rid,expires_at=now()+interval '24 hours' WHERE activity_id=a.id;
 END IF;
 SELECT status INTO state FROM public.registrations WHERE id=rid AND activity_id=a.id;
 RETURN jsonb_build_object('remaining',seats,'status',coalesce(state,'ready'));
END;
$$;
REVOKE ALL ON FUNCTION public.zy_trial_apply(uuid,integer,integer,text) FROM public;
GRANT EXECUTE ON FUNCTION public.zy_trial_apply(uuid,integer,integer,text) TO anon,authenticated;
COMMIT;
SELECT proname AS "接口",has_function_privilege('anon',oid,'execute') AS "匿名可请求"
FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('zy_trial_invite','zy_trial_apply','zy_mobile_review') ORDER BY proname;
