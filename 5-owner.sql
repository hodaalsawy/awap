-- حماية المالك: محدش يقدر يشيلك أو يوقفك
alter table admins add column if not exists is_owner boolean not null default false;
revoke all on admins from anon, authenticated;

-- رجّع نفسك كمشرف ومالك (حتى لو اتحذفت قبل كده)
insert into admins(user_id, is_owner)
select id, true from auth.users where lower(email) = 'hodaalsawy3@gmail.com'
on conflict (user_id) do update set is_owner = true;

create or replace function is_owner() returns boolean
language sql security definer stable set search_path = public as $$
  select exists(select 1 from admins where user_id = auth.uid() and is_owner)
$$;
grant execute on function is_owner() to authenticated;

drop function if exists list_admins();
create function list_admins() returns table(email text, is_owner boolean)
language sql security definer set search_path = public as $$
  select u.email::text, a.is_owner from admins a join auth.users u on u.id = a.user_id
  where is_admin() order by a.is_owner desc, 1;
$$;
grant execute on function list_admins() to authenticated;

create or replace function add_admin(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not is_owner() then raise exception 'owner_only'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'not_found'; end if;
  insert into admins(user_id) values (uid) on conflict do nothing;
  return 'ok';
end $$;

create or replace function remove_admin(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid; own boolean;
begin
  if not is_owner() then raise exception 'owner_only'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  select is_owner into own from admins where user_id = uid;
  if own then raise exception 'owner_protected'; end if;
  delete from admins where user_id = uid;
  return 'ok';
end $$;
grant execute on function add_admin(text), remove_admin(text) to authenticated;

create or replace function admin_update_user(p_id uuid, p_name text, p_banned boolean) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if exists(select 1 from admins where user_id = p_id) then
    if not is_owner() then raise exception 'owner_only'; end if;
    if p_banned is true and exists(select 1 from admins where user_id = p_id and is_owner) then
      raise exception 'owner_protected';
    end if;
  end if;
  update profiles set name = coalesce(nullif(trim(p_name), ''), name),
                      banned = coalesce(p_banned, banned)
  where id = p_id;
  return 'ok';
end $$;
