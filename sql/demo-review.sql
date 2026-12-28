BEGIN;
CREATE OR REPLACE FUNCTION public.zy_demo_review(p_id uuid, p_action text)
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
    AND c.phone='DEMO-NANZHEN-001' AND c.wechat_id='DEMO_WECHAT_001'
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
  SELECT jsonb_agg(jsonb_build_object('id',t.id,'kids',t.child_count,
   'adults',t.adult_count,'source',t.source,'status',t.status) ORDER BY t.created_at DESC)
  FROM public.registrations t JOIN public.customers c ON c.id=t.customer_id
  WHERE t.activity_id=a.id AND c.phone='DEMO-NANZHEN-001'
  AND c.wechat_id='DEMO_WECHAT_001'
  AND t.special_requests='仅为系统测试，授权时间为模拟数据'
 ),'[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.zy_demo_review(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.zy_demo_review(uuid,text) TO authenticated;
COMMIT;
SELECT has_function_privilege('anon','public.zy_demo_review(uuid,text)','EXECUTE') AS "匿名可调用",
has_function_privilege('authenticated','public.zy_demo_review(uuid,text)','EXECUTE') AS "登录后可请求";