-- صندوق إشعارات لكل حساب + سرعة الإرسال
create table if not exists notifications(
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,  -- فاضي = للكل
  title text not null,
  body text,
  created_at timestamptz not null default now());
create index if not exists notifications_created on notifications(created_at desc);
alter table notifications enable row level security;
revoke all on notifications from anon, authenticated;
grant select on notifications to authenticated;
drop policy if exists my_notifs on notifications;
drop policy if exists admin_notifs on notifications;
create policy my_notifs on notifications for select to authenticated using (user_id is null or user_id = auth.uid());
create policy admin_notifs on notifications for select to authenticated using (is_admin());
grant all on notifications to service_role;
grant usage, select on all sequences in schema public to service_role;

alter table profiles add column if not exists notif_seen_at timestamptz not null default now();

create or replace function notif_unread() returns int
language sql security definer stable set search_path = public as $$
  select count(*)::int from notifications n, profiles p
  where p.id = auth.uid() and (n.user_id is null or n.user_id = auth.uid()) and n.created_at > p.notif_seen_at;
$$;
create or replace function notif_mark_seen() returns void
language sql security definer set search_path = public as $$
  update profiles set notif_seen_at = now() where id = auth.uid();
$$;
create or replace function uid_by_email(p_email text) returns uuid
language sql security definer set search_path = public as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1;
$$;
revoke all on function uid_by_email(text) from public, anon, authenticated;
grant execute on function uid_by_email(text) to service_role;
grant execute on function notif_unread(), notif_mark_seen() to authenticated;
