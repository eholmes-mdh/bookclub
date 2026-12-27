-- Only for a database set up with schema.sql before 27 December 2026, 12:10.
-- A new database needs schema.sql alone. Run this once in the Supabase SQL Editor.
begin;

alter table public.members add column is_owner boolean not null default false, add column takes_part boolean not null default true,
  add column avatar text check (avatar ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$');
update public.members set is_admin = true, is_owner = true where id = (select id from public.members order by created_at limit 1);
alter table public.members add check (is_admin or takes_part), add check (is_admin or not is_owner);
alter table public.invites add column as_admin boolean not null default false;
grant insert (as_admin) on public.invites to authenticated;

-- False for admins who only run the club. Everything they add still works, but they are left out of lists, scores and stats.
create function private.takes_part(m uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.members where id = m and takes_part) $$;
revoke all on function private.takes_part(uuid) from public;
grant execute on function private.takes_part(uuid) to authenticated;

create or replace function public.join_club(p_name text, p_token text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  palette text[] := array['#8a1f3c','#7a4b8c','#2d6a9f','#a35a1c','#3e7354','#b0455f','#4a5a9c','#7d6a1f'];
  n int;
  make_admin boolean := true;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  if exists (select 1 from public.members where id = auth.uid()) then return true; end if;
  perform pg_advisory_xact_lock(724501);
  select count(*) into n from public.members;
  if n > 0 then
    update public.invites set used_at = now()
      where token = p_token and used_at is null and expires_at > now()
      returning as_admin into make_admin;
    if not found then raise exception 'INVITE_INVALID'; end if;
  end if;
  insert into public.members (id, name, colour, is_admin, is_owner)
    values (auth.uid(), trim(p_name), palette[1 + n % 8], make_admin, n = 0);
  return true;
end $$;

-- Admins can make other members admins, or undo it. The owner (whoever joined first) always stays one.
create function public.set_admin(p_member uuid, p_admin boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'ADMINS_ONLY'; end if;
  if exists (select 1 from public.members where id = p_member and is_owner) then raise exception 'OWNER_STAYS_ADMIN'; end if;
  update public.members set is_admin = p_admin, takes_part = takes_part or not p_admin where id = p_member;
end $$;

-- Members set their own picture; admins can set anyone's. The file lives in the private photos bucket.
create function public.set_avatar(p_member uuid, p_path text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member() or (p_member <> auth.uid() and not private.is_admin()) then raise exception 'ADMINS_ONLY'; end if;
  if p_path is not null and split_part(p_path, '/', 1) <> auth.uid()::text then raise exception 'NOT_YOUR_FILE'; end if;
  update public.members set avatar = p_path where id = p_member;
end $$;

-- An admin chooses whether they are reading along or only running the club.
create function public.set_taking_part(p_taking_part boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'ADMINS_ONLY'; end if;
  update public.members set takes_part = p_taking_part where id = auth.uid();
end $$;

revoke all on function public.set_admin(uuid, boolean), public.set_taking_part(boolean), public.set_avatar(uuid, text) from public, anon;
grant execute on function public.set_admin(uuid, boolean), public.set_taking_part(boolean), public.set_avatar(uuid, text) to authenticated;

create or replace function public.book_scores() returns table (book_id uuid, reviews bigint, open boolean, average numeric)
language sql stable security definer set search_path = '' as $$
  select r.book_id, count(*), private.revealed(r.book_id),
         case when private.revealed(r.book_id) then avg(r.score) end
  from public.reviews r where private.is_member() and private.takes_part(r.member_id) group by r.book_id
$$;

-- Each member's average only counts reviews that are open, so it gives nothing away.
create or replace function public.member_scores() returns table (member_id uuid, reviews bigint, average numeric)
language sql stable security definer set search_path = '' as $$
  select r.member_id, count(*), avg(r.score) filter (where private.revealed(r.book_id))
  from public.reviews r where private.is_member() and private.takes_part(r.member_id) group by r.member_id
$$;

drop policy "members see members" on public.members;
create policy "members see members" on public.members for select to authenticated using ((select private.is_member()) and (takes_part or id = (select auth.uid()) or (select private.is_admin())));
drop policy "admin removes others" on public.members;
create policy "admin removes others" on public.members for delete to authenticated using ((select private.is_admin()) and not is_owner and id <> (select auth.uid()));
drop policy "see own reviews, and all from the meet-up date" on public.reviews;
create policy "see own reviews, and all from the meet-up date" on public.reviews for select to authenticated 
  using ((select private.is_member()) and (member_id = (select auth.uid()) or (private.revealed(book_id) and private.takes_part(member_id))));
drop policy "members see progress" on public.progress;
create policy "members see progress" on public.progress for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
drop policy "members see replies" on public.rsvps;
create policy "members see replies" on public.rsvps for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
drop policy "post own review" on public.reviews;
create policy "post own review" on public.reviews for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
drop policy "edit own review" on public.reviews;
create policy "edit own review" on public.reviews for update to authenticated using (member_id = (select auth.uid())) with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
drop policy "add own progress" on public.progress;
create policy "add own progress" on public.progress for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
drop policy "edit own progress" on public.progress;
create policy "edit own progress" on public.progress for update to authenticated using (member_id = (select auth.uid())) with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
drop policy "add own reply" on public.rsvps;
create policy "add own reply" on public.rsvps for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
drop policy "edit own reply" on public.rsvps;
create policy "edit own reply" on public.rsvps for update to authenticated using (member_id = (select auth.uid())) with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));

commit;
