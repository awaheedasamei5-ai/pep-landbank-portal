create or replace function public.build_sales_daily_digest_snapshot(p_day date, p_kind text)
returns jsonb language sql security definer set search_path = public, pg_temp set row_security = off
as $$
  select jsonb_build_object(
    'date', p_day, 'kind', p_kind, 'timezone', 'Africa/Accra',
    'generatedAt', now(),
    'staff', coalesce((select jsonb_agg(jsonb_build_object(
      'key', profile.agent_key, 'name', profile.name,
      'tasks', coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'start',t.start_time,'end',t.end_time,'notes',t.notes,'contact',t.contact,'assignedBy',t.assigned_by_name,'status',t.status,'completedAt',t.completed_at,'rescheduledTo',t.rescheduled_to_id) order by t.start_time,t.title)
        from public.op_todos t where t.assigned_to = profile.agent_key and t.item_date = p_day), '[]'::jsonb),
      'pipeline', coalesce((select jsonb_build_object(
        'leads', count(*),
        'value', coalesce(sum(coalesce(l.grand_total, 0)), 0),
        'paid', coalesce(sum(coalesce(l.amt_paid, 0)), 0),
        'outstanding', coalesce(sum(greatest(coalesce(l.grand_total, 0) - coalesce(l.amt_paid, 0), 0)), 0),
        'stages', coalesce((select jsonb_agg(jsonb_build_object('stage', stage, 'count', count) order by stage)
          from (select coalesce(nullif(trim(s.stage), ''), 'Unspecified') as stage, count(*) as count
            from public.leads s where s.agent_key = profile.agent_key and s.deleted_at is null
            group by 1) stage_counts), '[]'::jsonb)
      ) from public.leads l where l.agent_key = profile.agent_key and l.deleted_at is null), '{}'::jsonb),
      'companyLeadsAssigned', coalesce((select count(*) from public.leads l
        where l.agent_key = 'company' and l.assigned_agent_key = profile.agent_key and l.deleted_at is null), 0),
      'followUps', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'client',a.client,'action',a.action,'outcome',a.outcome,'leadId',a.lead_id) order by a.client)
        from public.activity_log a where a.agent_key = profile.agent_key and a.follow = p_day), '[]'::jsonb),
      'leadNextActions', coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'client',l.name,'action',l.next_action) order by l.name)
        from public.leads l where (l.agent_key = profile.agent_key or l.assigned_agent_key = profile.agent_key) and l.deleted_at is null and l.next_action_date = p_day), '[]'::jsonb),
      'visitsScheduled', coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'client',v.name,'time',v.visit_time,'status',v.status,'leadId',v.lead_id) order by v.visit_time)
        from public.site_visits v where v.agent_key = profile.agent_key and v.deleted_at is null and v.visit_date = p_day), '[]'::jsonb),
      'newLeads', coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'client',l.name,'source',l.lead_source,'stage',l.stage) order by l.name)
        from public.leads l where l.agent_key = profile.agent_key and l.deleted_at is null and l.date_added = p_day), '[]'::jsonb),
      'calls', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'client',a.client,'action',a.action,'outcome',a.outcome,'leadId',a.lead_id,'at',a.created_at) order by a.created_at)
        from public.activity_log a where a.agent_key = profile.agent_key and (a.created_at at time zone 'Africa/Accra')::date = p_day and (lower(trim(a.action)) = 'call' or (lower(trim(a.action)) = 'pipeline update' and lower(trim(coalesce(a.method,''))) in ('phone call','phone')))), '[]'::jsonb),
      'otherActivity', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'client',a.client,'action',a.action,'at',a.created_at) order by a.created_at)
        from public.activity_log a where a.agent_key = profile.agent_key and (a.created_at at time zone 'Africa/Accra')::date = p_day and lower(trim(a.action)) not in ('payment logged','payment deleted','payment corrected','stage changed') and not (lower(trim(a.action)) = 'call' or (lower(trim(a.action)) = 'pipeline update' and lower(trim(coalesce(a.method,''))) in ('phone call','phone')))), '[]'::jsonb),
      'visitRequests', coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'client',v.name,'visitDate',v.visit_date,'status',v.status,'leadId',v.lead_id) order by v.created_at)
        from public.site_visits v where v.agent_key = profile.agent_key and v.deleted_at is null and (v.created_at at time zone 'Africa/Accra')::date = p_day), '[]'::jsonb),
      'approvedReceipts', coalesce((select jsonb_agg(jsonb_build_object('id',pay.id,'client',pay.client_name,'amount',pay.amount,'receipt',pay.receipt_number,'leadId',pay.lead_id) order by pay.client_name)
        from public.payments pay where pay.agent_key = profile.agent_key and pay.status = 'approved' and pay.payment_date = p_day), '[]'::jsonb),
      'tasksCompletedToday', coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'completedAt',t.completed_at) order by t.completed_at)
        from public.op_todos t where t.assigned_to = profile.agent_key and t.completed_at is not null and (t.completed_at at time zone 'Africa/Accra')::date = p_day), '[]'::jsonb),
      'tasksMissed', coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'dueDate',t.item_date) order by t.item_date,t.title)
        from public.op_todos t where t.assigned_to = profile.agent_key and t.status = 'open' and t.item_date < p_day), '[]'::jsonb)
    ) order by profile.name) from public.profiles profile where profile.active and profile.role <> 'manager'), '[]'::jsonb)
  );
$$;
