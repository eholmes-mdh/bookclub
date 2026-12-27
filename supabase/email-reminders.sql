-- Emails everyone taking part a week before and the day before each meet-up.
-- Needs a Resend account with your domain verified, and your Resend API key saved in Supabase Vault
-- under the name resend_api_key. Until the key is there, this does nothing.
-- Safe to run again if you change the sender address below.
begin;

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Remembers what has been sent, so nobody gets the same reminder twice.
create table if not exists private.reminders_sent (
  meetup_id uuid not null references public.meetups(id) on delete cascade,
  days_before int not null,
  meet_date date not null,
  sent_at timestamptz not null default now(),
  primary key (meetup_id, days_before, meet_date)
);

create or replace function private.html(t text) returns text
language sql immutable set search_path = '' as
$$ select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;') $$;

create or replace function private.send_reminders() returns int
language plpgsql security definer set search_path = '' as $$
declare
  sender constant text := 'Read Sip Repeat <hello@bookclub.mdhconsulting.co.uk>';
  site constant text := 'https://bookclub.mdhconsulting.co.uk';
  api_key text;
  m record;
  emails jsonb;
  total int := 0;
begin
  select decrypted_secret into api_key from vault.decrypted_secrets where name = 'resend_api_key';
  if api_key is null then return 0; end if;

  for m in
    select u.*, b.title, h.name as host,
           (u.starts_at at time zone 'Europe/London') as local_time,
           (u.starts_at at time zone 'Europe/London')::date - (now() at time zone 'Europe/London')::date as days,
           (select string_agg(i.item || coalesce(' (' || c.name || ')', ' (still needed)'), ', ' order by i.created_at)
              from public.bring_items i left join public.members c on c.id = i.member_id and c.takes_part where i.meetup_id = u.id) as list
    from public.meetups u
    left join public.books b on b.id = u.book_id
    left join public.members h on h.id = u.host_id and h.takes_part
    where (u.starts_at at time zone 'Europe/London')::date - (now() at time zone 'Europe/London')::date in (1, 7)
  loop
    insert into private.reminders_sent (meetup_id, days_before, meet_date) values (m.id, m.days, m.local_time::date) on conflict do nothing;
    if not found then continue; end if;

    select jsonb_agg(jsonb_build_object(
      'from', sender,
      'to', jsonb_build_array(a.email),
      'subject', 'Book club ' || case m.days when 1 then 'is tomorrow' else 'is in a week' end || coalesce(': ' || m.title, ''),
      'text', 'Hi ' || p.name || E',\n\n' || 'Book club is ' || case m.days when 1 then 'tomorrow, ' else 'a week today, ' end
        || to_char(m.local_time, 'FMDay FMDD FMMonth') || ' at ' || to_char(m.local_time, 'HH24:MI') || ', ' || m.place || '.'
        || coalesce(E'\n\nBook: ' || m.title, '') || coalesce(E'\nHost: ' || m.host, '') || coalesce(E'\nNote: ' || nullif(m.note, ''), '') || coalesce(E'\nBringing: ' || m.list, '')
        || E'\n\nReply and update your progress: ' || site || E'\n\nYou can turn reminders off in your account.',
      'html', '<div style="font:16px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#0f2430;max-width:480px;margin:auto;padding:24px;background:#edf5f9;border-radius:20px"><p>Hi ' || private.html(p.name) || ',</p>'
        || '<h1 style="font-size:24px;line-height:1.2;margin:0 0 12px">Book club is ' || case m.days when 1 then 'tomorrow' else 'a week today' end || '</h1>'
        || '<p style="margin:0 0 16px"><b>' || to_char(m.local_time, 'FMDay FMDD FMMonth') || ' at ' || to_char(m.local_time, 'HH24:MI') || '</b><br>' || private.html(m.place)
        || coalesce('<br>Book: ' || private.html(m.title), '') || coalesce('<br>Host: ' || private.html(m.host), '') || coalesce('<br>Note: ' || private.html(nullif(m.note, '')), '') || coalesce('<br>Bringing: ' || private.html(m.list), '') || '</p>'
        || '<p><a href="' || site || '" style="display:inline-block;background:#22658a;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:99px">Open Read Sip Repeat</a></p>'
        || '<p style="font-size:13px;color:#5b717d">You can turn reminders off in your account.</p></div>'))
      into emails
      from (select * from public.members where takes_part and email_reminders order by created_at limit 100) p join auth.users a on a.id = p.id where a.email is not null;

    if emails is null then continue; end if;
    perform net.http_post(url := 'https://api.resend.com/emails/batch', body := emails,
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || api_key, 'User-Agent', 'read-sip-repeat/1.0'),
      timeout_milliseconds := 15000);
    total := total + jsonb_array_length(emails);
  end loop;
  return total;
end $$;
revoke all on function private.send_reminders(), private.html(text) from public, anon, authenticated;

-- Every day at 9am GMT, which is 10am during British Summer Time.
select cron.schedule('book-club-reminders', '0 9 * * *', 'select private.send_reminders()');

commit;
