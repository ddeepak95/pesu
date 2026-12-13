-- Template permissions call this helper with an empty caller search path.
create or replace function public.is_class_co_teacher(p_class_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.class_teachers
    where class_id = p_class_id and teacher_id = auth.uid()
  )
$$;
