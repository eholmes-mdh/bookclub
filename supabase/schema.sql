-- Read Sip Repeat: database, privacy rules and storage.
-- Run once in Supabase: SQL Editor > New query > paste everything > Run.
-- It is one transaction, so if anything fails nothing is changed.
begin;

create schema if not exists private;
grant usage on schema private to authenticated;

-- Tables -------------------------------------------------------------------

create table public.members (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  colour text not null default '#8a1f3c' check (colour ~ '^#[0-9a-f]{6}$'),
  is_admin boolean not null default false,
  is_owner boolean not null default false,
  takes_part boolean not null default true,
  avatar text check (avatar ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  created_at timestamptz not null default now(),
  check (is_admin or takes_part),
  check (is_admin or not is_owner)
);

create table public.books (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 1 and 200),
  author text not null check (char_length(trim(author)) between 1 and 200),
  status text not null default 'rec' check (status in ('rec','now','read')),
  cover_url text check (cover_url ~ '^https://' and char_length(cover_url) < 600),
  hardback_pages int check (hardback_pages between 1 and 9999),
  paperback_pages int check (paperback_pages between 1 and 9999),
  first_published int check (first_published between -3000 and 2200),
  genre text check (char_length(genre) <= 80),
  about text check (char_length(about) <= 2000),
  why text check (char_length(why) <= 500),
  added_by uuid default auth.uid() references public.members(id) on delete set null,
  edited_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now(),
  finished_on date
);
create unique index one_current_book on public.books (status) where status = 'now';
create unique index one_copy_of_each_book on public.books (lower(trim(title)), lower(trim(author)));

create table public.reviews (
  book_id uuid not null references public.books(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  score int not null check (score between 1 and 10),
  body text not null default '' check (char_length(body) <= 4000),
  created_at timestamptz not null default now(),
  primary key (book_id, member_id)
);

-- page is a page number, or a percentage when format is kindle.
-- carried keeps someone's place (0 to 1) when they switch to an edition with no page count yet.
create table public.progress (
  book_id uuid not null references public.books(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  format text not null check (format in ('hardback','paperback','kindle')),
  page int check (page between 0 and 9999),
  carried real not null default 0 check (carried between 0 and 1),
  updated_at timestamptz not null default now(),
  primary key (book_id, member_id),
  check (format <> 'kindle' or page <= 100)
);

create table public.meetups (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  place text not null check (char_length(trim(place)) between 1 and 200),
  note text not null default '' check (char_length(note) <= 1000),
  book_id uuid references public.books(id) on delete set null,
  created_by uuid default auth.uid() references public.members(id) on delete set null
);

create table public.rsvps (
  meetup_id uuid not null references public.meetups(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  reply text not null check (reply in ('going','maybe','no')),
  primary key (meetup_id, member_id)
);

create table public.invites (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  label text not null check (char_length(trim(label)) between 1 and 80),
  created_by uuid default auth.uid() references public.members(id) on delete set null,
  expires_at timestamptz not null default now() + interval '14 days',
  used_at timestamptz,
  as_admin boolean not null default false
);

-- Pictures from each meet-up. The files live in the private photos bucket at path || '.jpg' and path || '_t.jpg'.
create table public.photos (
  id uuid primary key default gen_random_uuid(),
  meetup_id uuid not null references public.meetups(id) on delete cascade,
  member_id uuid default auth.uid() references public.members(id) on delete set null,
  path text not null unique check (path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  created_at timestamptz not null default now()
);
create index photos_by_meetup on public.photos (meetup_id);

-- Helpers ------------------------------------------------------------------

create function private.is_member() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.members where id = auth.uid()) $$;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.members where id = auth.uid() and is_admin) $$;

-- False for admins who only run the club. Everything they add still works, but they are left out of lists, scores and stats.
create function private.takes_part(m uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.members where id = m and takes_part) $$;

-- Reviews and scores open to everyone from the start of the day the club meets for that book (UK time).
-- Finished books that never had a meet-up, such as ones read before the app, are open straight away.
create function private.revealed(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.meetups where book_id = b
           and (starts_at at time zone 'Europe/London')::date <= (now() at time zone 'Europe/London')::date)
      or (exists (select 1 from public.books where id = b and status = 'read')
          and not exists (select 1 from public.meetups where book_id = b))
$$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated;

create function private.stamp_book() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    new.finished_on := case when new.status = 'read' then coalesce(new.finished_on, current_date) end;
    if new.status = 'rec' then
      update public.meetups set book_id = null where book_id = new.id and starts_at > now();
    end if;
  end if;
  if (new.title, new.author, new.cover_url, new.hardback_pages, new.paperback_pages, new.first_published, new.genre, new.about)
     is distinct from
     (old.title, old.author, old.cover_url, old.hardback_pages, old.paperback_pages, old.first_published, old.genre, old.about) then
    new.edited_by := auth.uid();
  end if;
  return new;
end $$;
create trigger stamp_book before update on public.books for each row execute function private.stamp_book();

create function private.stamp_new_book() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.finished_on := case when new.status = 'read' then coalesce(new.finished_on, current_date) end;
  return new;
end $$;
create trigger stamp_new_book before insert on public.books for each row execute function private.stamp_new_book();

-- Joining: the first person in becomes an admin and the owner. Everyone after that needs an invite link.
create function public.join_club(p_name text, p_token text default null) returns boolean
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

-- Picking the next read: finishes the current book and starts the new one together.
create function public.choose_book(p_book uuid) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  update public.books set status = 'read' where status = 'now' and id <> p_book;
  update public.books set status = 'now' where id = p_book;
  if not found then raise exception 'BOOK_NOT_FOUND'; end if;
  update public.meetups set book_id = p_book where book_id is null and starts_at > now();
end $$;

-- How many reviews are in, plus the average once the reviews are open.
create function public.book_scores() returns table (book_id uuid, reviews bigint, open boolean, average numeric)
language sql stable security definer set search_path = '' as $$
  select r.book_id, count(*), private.revealed(r.book_id),
         case when private.revealed(r.book_id) then avg(r.score) end
  from public.reviews r where private.is_member() and private.takes_part(r.member_id) group by r.book_id
$$;

-- Each member's average only counts reviews that are open, so it gives nothing away.
create function public.member_scores() returns table (member_id uuid, reviews bigint, average numeric)
language sql stable security definer set search_path = '' as $$
  select r.member_id, count(*), avg(r.score) filter (where private.revealed(r.book_id))
  from public.reviews r where private.is_member() and private.takes_part(r.member_id) group by r.member_id
$$;

revoke all on function public.join_club(text, text), public.choose_book(uuid), public.book_scores(), public.member_scores(), public.set_admin(uuid, boolean), public.set_taking_part(boolean), public.set_avatar(uuid, text) from public, anon;
grant execute on function public.join_club(text, text), public.choose_book(uuid), public.book_scores(), public.member_scores(), public.set_admin(uuid, boolean), public.set_taking_part(boolean), public.set_avatar(uuid, text) to authenticated;

-- Who can touch which columns ----------------------------------------------

revoke all on public.members, public.books, public.reviews, public.progress, public.meetups, public.rsvps, public.invites, public.photos from anon, authenticated;
grant select, delete on public.members, public.books, public.reviews, public.progress, public.meetups, public.rsvps, public.invites, public.photos to authenticated;
grant insert (meetup_id, path) on public.photos to authenticated;
grant update (name, colour) on public.members to authenticated;
grant insert (title, author, status, cover_url, hardback_pages, paperback_pages, first_published, genre, about, why, finished_on),
      update (title, author, status, cover_url, hardback_pages, paperback_pages, first_published, genre, about, why, finished_on) on public.books to authenticated;
grant insert (book_id, member_id, score, body), update (book_id, member_id, score, body) on public.reviews to authenticated;
grant insert (book_id, member_id, format, page, carried, updated_at), update (book_id, member_id, format, page, carried, updated_at) on public.progress to authenticated;
grant insert (starts_at, place, note, book_id), update (starts_at, place, note, book_id) on public.meetups to authenticated;
grant insert (meetup_id, member_id, reply), update (meetup_id, member_id, reply) on public.rsvps to authenticated;
grant insert (label, as_admin) on public.invites to authenticated;

-- Who can see and change which rows ----------------------------------------

alter table public.members  enable row level security;
alter table public.books    enable row level security;
alter table public.reviews  enable row level security;
alter table public.progress enable row level security;
alter table public.meetups  enable row level security;
alter table public.rsvps    enable row level security;
alter table public.invites  enable row level security;
alter table public.photos   enable row level security;

create policy "members see members" on public.members for select to authenticated using ((select private.is_member()) and (takes_part or id = (select auth.uid()) or (select private.is_admin())));
create policy "edit own profile" on public.members for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "admin removes others" on public.members for delete to authenticated using ((select private.is_admin()) and not is_owner and id <> (select auth.uid()));

create policy "members see books" on public.books for select to authenticated using ((select private.is_member()));
create policy "members add books" on public.books for insert to authenticated with check ((select private.is_member()));
create policy "members edit books" on public.books for update to authenticated using ((select private.is_member())) with check ((select private.is_member()));
create policy "adder or admin removes books" on public.books for delete to authenticated using ((select private.is_member()) and (added_by = (select auth.uid()) or (select private.is_admin())));

create policy "see own reviews, and all from the meet-up date" on public.reviews for select to authenticated 
  using ((select private.is_member()) and (member_id = (select auth.uid()) or (private.revealed(book_id) and private.takes_part(member_id))));
create policy "post own review" on public.reviews for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "edit own review" on public.reviews for update to authenticated using (member_id = (select auth.uid())) with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "delete own review" on public.reviews for delete to authenticated using (member_id = (select auth.uid()));

create policy "members see progress" on public.progress for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
create policy "add own progress" on public.progress for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "edit own progress" on public.progress for update to authenticated using (member_id = (select auth.uid())) with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));

create policy "members see meetups" on public.meetups for select to authenticated using ((select private.is_member()));
create policy "members plan meetups" on public.meetups for insert to authenticated with check ((select private.is_member()));
create policy "members change meetups" on public.meetups for update to authenticated using ((select private.is_member())) with check ((select private.is_member()));
create policy "planner or admin cancels meetups" on public.meetups for delete to authenticated using ((select private.is_member()) and (created_by = (select auth.uid()) or (select private.is_admin())));

create policy "members see replies" on public.rsvps for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
create policy "add own reply" on public.rsvps for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "edit own reply" on public.rsvps for update to authenticated using (member_id = (select auth.uid())) with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));

create policy "admin sees invites" on public.invites for select to authenticated using ((select private.is_admin()));
create policy "admin creates invites" on public.invites for insert to authenticated with check ((select private.is_admin()));
create policy "admin cancels invites" on public.invites for delete to authenticated using ((select private.is_admin()));

create policy "members see photos" on public.photos for select to authenticated using ((select private.is_member()));
create policy "members add photos" on public.photos for insert to authenticated with check ((select private.is_member()) and split_part(path, '/', 1) = (select auth.uid())::text);
create policy "adder or admin removes photos" on public.photos for delete to authenticated using ((select private.is_member()) and (member_id = (select auth.uid()) or (select private.is_admin())));

-- Cover photos -------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('covers', 'covers', true, 2097152, array['image/jpeg'])
on conflict (id) do nothing;

create policy "members upload covers" on storage.objects for insert to authenticated
  with check (bucket_id = 'covers' and (select private.is_member()) and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Meet-up photos: private, so a file only opens for signed-in members, through links that expire.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

create policy "members open photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (select private.is_member()));
create policy "members upload photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (select private.is_member()) and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "adder or admin deletes photo files" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (select private.is_member()) and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_admin())));

-- Extras: date poll, discussion questions, who's bringing what, notes by page, already-read, wine and reminders -------------

alter table public.members add column email_reminders boolean not null default true;
grant update (email_reminders) on public.members to authenticated;
alter table public.meetups add column host_id uuid references public.members(id) on delete set null;
grant insert (host_id), update (host_id) on public.meetups to authenticated;

-- One poll at a time: every row here is a date being considered.
create table public.poll_dates (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null unique,
  created_by uuid default auth.uid() references public.members(id) on delete set null
);
create table public.poll_votes (
  date_id uuid not null references public.poll_dates(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  primary key (date_id, member_id)
);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books(id) on delete cascade,
  member_id uuid default auth.uid() references public.members(id) on delete set null,
  body text not null check (char_length(trim(body)) between 1 and 600),
  created_at timestamptz not null default now()
);

-- place is how far through the book the note is, from 0 to 1, so it means the same in every edition.
create table public.notes (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  place double precision not null check (place between 0 and 1),
  body text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table public.bring_items (
  id uuid primary key default gen_random_uuid(),
  meetup_id uuid not null references public.meetups(id) on delete cascade,
  item text not null check (char_length(trim(item)) between 1 and 80),
  member_id uuid references public.members(id) on delete set null,
  created_by uuid default auth.uid() references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.already_read (
  book_id uuid not null references public.books(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  primary key (book_id, member_id)
);

create table public.wines (
  id uuid primary key default gen_random_uuid(),
  meetup_id uuid not null references public.meetups(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  kind text not null check (kind in ('red','white','rose','fizz','other')),
  added_by uuid default auth.uid() references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.wine_scores (
  wine_id uuid not null references public.wines(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  score int not null check (score between 1 and 10),
  primary key (wine_id, member_id)
);

-- How far through a book the signed-in member is, from 0 to 1.
create function private.my_place(b uuid) returns double precision
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select least(1, case when t.pages > 0 and p.page is not null then p.page::double precision / t.pages else p.carried end)
    from public.progress p join public.books k on k.id = p.book_id
    cross join lateral (select case p.format when 'kindle' then 100 when 'hardback' then k.hardback_pages else k.paperback_pages end as pages) t
    where p.book_id = b and p.member_id = auth.uid()), 0)
$$;
revoke all on function private.my_place(uuid) from public;
grant execute on function private.my_place(uuid) to authenticated;

-- How many questions and notes exist, without giving away what they say.
create function public.waiting_counts() returns table (book_id uuid, questions bigint, notes bigint)
language sql stable security definer set search_path = '' as $$
  select b.id, (select count(*) from public.questions q where q.book_id = b.id),
         (select count(*) from public.notes n where n.book_id = b.id and private.takes_part(n.member_id))
  from public.books b where private.is_member() and b.status <> 'rec'
$$;

-- Turns the chosen date into the meet-up. Everyone who ticked it is marked as going.
create function public.choose_date(p_date uuid, p_place text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_when timestamptz;
  v_meet uuid;
begin
  if not private.is_member() then raise exception 'MEMBERS_ONLY'; end if;
  select starts_at into v_when from public.poll_dates where id = p_date;
  if v_when is null then raise exception 'DATE_GONE'; end if;
  select id into v_meet from public.meetups where starts_at > now() order by starts_at limit 1;
  if v_meet is null then
    insert into public.meetups (starts_at, place, book_id, created_by)
      values (v_when, trim(p_place), (select id from public.books where status = 'now'), auth.uid()) returning id into v_meet;
  else
    update public.meetups set starts_at = v_when, place = trim(p_place) where id = v_meet;
    delete from public.rsvps where meetup_id = v_meet;
  end if;
  insert into public.rsvps (meetup_id, member_id, reply) select v_meet, member_id, 'going' from public.poll_votes where date_id = p_date;
  delete from public.poll_dates where id is not null;
end $$;

-- Take or give back something on the list. You can't take what someone else has already claimed.
create function public.claim_item(p_item uuid, p_mine boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.takes_part(auth.uid()) then raise exception 'MEMBERS_ONLY'; end if;
  update public.bring_items set member_id = case when p_mine then auth.uid() end
    where id = p_item and (member_id is null or member_id = auth.uid());
  if not found then raise exception 'ALREADY_CLAIMED'; end if;
end $$;

revoke all on function public.waiting_counts(), public.choose_date(uuid, text), public.claim_item(uuid, boolean) from public, anon;
grant execute on function public.waiting_counts(), public.choose_date(uuid, text), public.claim_item(uuid, boolean) to authenticated;

revoke all on public.poll_dates, public.poll_votes, public.questions, public.notes, public.bring_items, public.already_read, public.wines, public.wine_scores from anon, authenticated;
grant select, delete on public.poll_dates, public.poll_votes, public.questions, public.notes, public.bring_items, public.already_read, public.wines, public.wine_scores to authenticated;
grant insert (starts_at) on public.poll_dates to authenticated;
grant insert (date_id) on public.poll_votes to authenticated;
grant insert (book_id, body) on public.questions to authenticated;
grant insert (book_id, place, body) on public.notes to authenticated;
grant insert (meetup_id, item, member_id) on public.bring_items to authenticated;
grant insert (book_id) on public.already_read to authenticated;
grant insert (meetup_id, name, kind) on public.wines to authenticated;
grant insert (wine_id, member_id, score), update (wine_id, member_id, score) on public.wine_scores to authenticated;

alter table public.poll_dates   enable row level security;
alter table public.poll_votes   enable row level security;
alter table public.questions    enable row level security;
alter table public.notes        enable row level security;
alter table public.bring_items  enable row level security;
alter table public.already_read enable row level security;
alter table public.wines        enable row level security;
alter table public.wine_scores  enable row level security;

create policy "members see poll dates" on public.poll_dates for select to authenticated using ((select private.is_member()));
create policy "members suggest dates" on public.poll_dates for insert to authenticated with check ((select private.is_member()) and starts_at > now());
create policy "suggester or admin removes dates" on public.poll_dates for delete to authenticated using ((select private.is_member()) and (created_by = (select auth.uid()) or (select private.is_admin())));
create policy "members see votes" on public.poll_votes for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
create policy "add own vote" on public.poll_votes for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "remove own vote" on public.poll_votes for delete to authenticated using (member_id = (select auth.uid()));

create policy "see own questions, and all from the meet-up date" on public.questions for select to authenticated using ((select private.is_member()) and (member_id = (select auth.uid()) or private.revealed(book_id)));
create policy "members ask questions" on public.questions for insert to authenticated with check ((select private.is_member()) and member_id = (select auth.uid()));
create policy "asker or admin removes questions" on public.questions for delete to authenticated using ((select private.is_member()) and (member_id = (select auth.uid()) or (select private.is_admin())));

create policy "see notes up to where you are" on public.notes for select to authenticated
  using ((select private.is_member()) and (member_id = (select auth.uid()) or (private.takes_part(member_id) and (private.revealed(book_id) or place <= private.my_place(book_id) + 0.000001))));
create policy "write own notes" on public.notes for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "delete own notes" on public.notes for delete to authenticated using (member_id = (select auth.uid()));

create policy "members see the list" on public.bring_items for select to authenticated using ((select private.is_member()));
create policy "members add to the list" on public.bring_items for insert to authenticated
  with check ((select private.is_member()) and (member_id is null or (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())))));
create policy "adder or admin removes from the list" on public.bring_items for delete to authenticated using ((select private.is_member()) and (created_by = (select auth.uid()) or (select private.is_admin())));

create policy "members see who has read what" on public.already_read for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
create policy "say you have read it" on public.already_read for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "take that back" on public.already_read for delete to authenticated using (member_id = (select auth.uid()));

create policy "members see wines" on public.wines for select to authenticated using ((select private.is_member()));
create policy "members add wines" on public.wines for insert to authenticated with check ((select private.is_member()));
create policy "adder or admin removes wines" on public.wines for delete to authenticated using ((select private.is_member()) and (added_by = (select auth.uid()) or (select private.is_admin())));
create policy "members see wine scores" on public.wine_scores for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
create policy "score a wine" on public.wine_scores for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "change own wine score" on public.wine_scores for update to authenticated using (member_id = (select auth.uid())) with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));

-- Club settings: one row, read by members and changed only by admins -------------

create table if not exists public.settings (
  id boolean primary key default true check (id),
  fair_odds boolean not null default true,
  skip_read boolean not null default true
);
alter table public.settings
  add column if not exists plan_meetups text not null default 'everyone' check (plan_meetups in ('everyone', 'admins')),
  add column if not exists invite_days int not null default 14 check (invite_days between 1 and 90),
  add column if not exists reviews_open text not null default 'day' check (reviews_open in ('day', 'start', 'after', 'now'));
insert into public.settings default values on conflict do nothing;
revoke all on public.settings from anon, authenticated;
grant select, update (fair_odds, skip_read, plan_meetups, invite_days, reviews_open) on public.settings to authenticated;
alter table public.settings enable row level security;
drop policy if exists "members see settings" on public.settings;
create policy "members see settings" on public.settings for select to authenticated using ((select private.is_member()));
drop policy if exists "admins change settings" on public.settings;
create policy "admins change settings" on public.settings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- How long invites last. Changing it only affects new invites.
create or replace function private.invite_days() returns int
language sql stable security definer set search_path = '' as $$ select invite_days from public.settings $$;
alter table public.invites alter column expires_at set default now() + private.invite_days() * interval '1 day';

-- Who can plan, move and cancel meet-ups. Anyone can still suggest and vote on dates.
create or replace function private.can_plan() returns boolean
language sql stable security definer set search_path = '' as
$$ select private.is_admin() or (private.is_member() and exists (select 1 from public.settings where plan_meetups = 'everyone')) $$;
drop policy if exists "members plan meetups" on public.meetups;
create policy "members plan meetups" on public.meetups for insert to authenticated with check ((select private.can_plan()));
drop policy if exists "members change meetups" on public.meetups;
create policy "members change meetups" on public.meetups for update to authenticated using ((select private.can_plan())) with check ((select private.can_plan()));
drop policy if exists "planner or admin cancels meetups" on public.meetups;
create policy "planner or admin cancels meetups" on public.meetups for delete to authenticated using ((select private.can_plan()) and (created_by = (select auth.uid()) or (select private.is_admin())));

create or replace function public.choose_date(p_date uuid, p_place text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_when timestamptz;
  v_meet uuid;
begin
  if not private.is_member() then raise exception 'MEMBERS_ONLY'; end if;
  if not private.can_plan() then raise exception 'ADMINS_PLAN'; end if;
  select starts_at into v_when from public.poll_dates where id = p_date;
  if v_when is null then raise exception 'DATE_GONE'; end if;
  select id into v_meet from public.meetups where starts_at > now() order by starts_at limit 1;
  if v_meet is null then
    insert into public.meetups (starts_at, place, book_id, created_by)
      values (v_when, trim(p_place), (select id from public.books where status = 'now'), auth.uid()) returning id into v_meet;
  else
    update public.meetups set starts_at = v_when, place = trim(p_place) where id = v_meet;
    delete from public.rsvps where meetup_id = v_meet;
  end if;
  insert into public.rsvps (meetup_id, member_id, reply) select v_meet, member_id, 'going' from public.poll_votes where date_id = p_date;
  delete from public.poll_dates where id is not null;
end $$;

-- True once the club has reached the meet-up day for a book (UK time), or if a finished book never had one.
create or replace function private.has_met(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.meetups where book_id = b
           and (starts_at at time zone 'Europe/London')::date <= (now() at time zone 'Europe/London')::date)
      or (exists (select 1 from public.books where id = b and status = 'read')
          and not exists (select 1 from public.meetups where book_id = b))
$$;

-- When reviews, scores and questions open: on the day, when the meet-up starts, the day after, or straight away.
create or replace function private.revealed(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case (select reviews_open from public.settings)
    when 'now' then true
    when 'start' then exists (select 1 from public.meetups where book_id = b and starts_at <= now())
    when 'after' then exists (select 1 from public.meetups where book_id = b
      and (starts_at at time zone 'Europe/London')::date < (now() at time zone 'Europe/London')::date)
    else private.has_met(b) end
    or (exists (select 1 from public.books where id = b and status = 'read')
        and not exists (select 1 from public.meetups where book_id = b))
$$;

-- Notes can hold spoilers, so they keep their own rule: as far as you've read, or everything from the meet-up day.
drop policy if exists "see notes up to where you are" on public.notes;
create policy "see notes up to where you are" on public.notes for select to authenticated
  using ((select private.is_member()) and (member_id = (select auth.uid()) or (private.takes_part(member_id) and (private.has_met(book_id) or place <= private.my_place(book_id) + 0.000001))));

revoke all on function private.invite_days(), private.can_plan(), private.has_met(uuid) from public;
grant execute on function private.invite_days(), private.can_plan(), private.has_met(uuid) to authenticated;

commit;
