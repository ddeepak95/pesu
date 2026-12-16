-- resolved_assignment evaluates access policies with an empty search path.
-- Keep both membership checks independent of the caller's path.
create or replace function public.is_class_student(p_class_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.class_students
    where class_id = p_class_id and student_id = auth.uid()
  )
$$;

create or replace function public.is_student_in_group(p_class_id uuid, p_group_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.class_students cs
    join public.class_group_memberships cgm
      on cs.class_id = cgm.class_id and cs.student_id = cgm.student_id
    where cs.class_id = p_class_id
      and cs.student_id = auth.uid()
      and cgm.group_id = p_group_id
      and cs.status = 'active'
  )
$$;
