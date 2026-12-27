'use strict';
{
const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const cfg = window.CONFIG || {}, ready = /^https?:\/\//.test(cfg.url) && cfg.key;
const db = ready ? supabase.createClient(cfg.url.trim().replace(/\/$/, ''), cfg.key.trim()) : null;
const store = { get(k) { try { return localStorage.getItem(k) } catch { return null } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} } };
const DAY = 864e5, HOME = location.origin + location.pathname.replace(/[^/]*$/, '');

/* ---------- state ---------- */
let user = null, me = null, tab = 'shelf', openBook = null, rate = 0, busy = false;
let members = [], books = [], reviews = [], progress = [], meetups = [], rsvps = [], invites = [], photos = [], bookScores = {}, memberScores = {};
// These arrive with upgrade-extras.sql. Until it has been run, the app works without them.
let extras = false, dates = [], votes = [], questions = [], notes = [], items = [], haveRead = [], wines = [], sips = [], waiting = {}, canMail = false;
// Club-wide rules, changed by admins. They arrive with upgrade-settings.sql; until then the defaults apply.
let rules = { fair_odds: true, skip_read: true }, canSet = false;
const canPlan = () => rules.plan_meetups !== 'admins' || me.is_admin, inviteDays = () => rules.invite_days || 14;

/* ---------- small helpers ---------- */
const ERR = {
  NOT_YOUR_FILE: 'That picture couldn’t be saved. Try choosing it again.',
  OWNER_STAYS_ADMIN: 'The person who set up the club always stays an admin.',
  ADMINS_ONLY: 'Only admins can do that.',
  BAD_EMAIL: 'That email address doesn’t look right. The invite is still in your list.',
  JUST_SENT: 'That was sent less than a minute ago. Give it a moment.',
  EMAIL_NOT_READY: 'Email isn’t set up yet. Copy the link instead.',
  ALREADY_CLAIMED: 'Someone else has just taken that one.',
  ADMINS_PLAN: 'Only admins can set the date at the moment.',
  DATE_GONE: 'That date is no longer in the poll.',
  poll_dates_starts_at_key: 'That date is already in the poll.',
  INVITE_INVALID: 'That invite link has been used or has expired. Ask your club admin for a new one.',
  'Invalid login credentials': 'That email and password don’t match. Try again or reset your password.',
  'Email not confirmed': 'Open the confirmation email we sent you first, then sign in.',
  'has already been registered': 'Another account already uses that email address.',
  'email rate limit': 'Too many emails have been sent just now. Try again in an hour.',
  'For security purposes': 'Please wait a minute before trying again.',
  'User already registered': 'There’s already an account for that email. Sign in instead.',
  'Signups not allowed for otp': 'There’s no account for that email. Use your invite link to join.',
  one_copy_of_each_book: 'That book is already in the club.',
  'Failed to fetch': 'Can’t reach the club right now. Check your connection and try again.'
};
const friendly = e => { const m = e?.message || String(e); for (const k in ERR) if (m.includes(k)) return ERR[k]; console.error(e); return m };
const ok = r => { if (r.error) throw r.error; return r.data };
let tt;
const toast = m => { const t = $('toast'); t.textContent = m; try { t.hidePopover() } catch {} try { t.showPopover() } catch {} clearTimeout(tt); tt = setTimeout(() => { try { t.hidePopover() } catch {} }, 4500) };
async function run(btn, fn) {
  if (btn?.getAttribute('aria-busy') === 'true') return;
  btn?.setAttribute('aria-busy', 'true');
  try { await fn() } catch (e) { toast(friendly(e)) } finally { btn?.removeAttribute('aria-busy') }
}
const f1 = n => Number(n).toFixed(1).replace('.0', '');
const count = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
const localDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDay = (d, o = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(d).toLocaleDateString('en-GB', o);
const fmtTime = d => new Date(d).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
const by = s => books.filter(b => b.status === s), book = id => books.find(b => b.id === id), current = () => by('now')[0];
const member = id => members.find(m => m.id === id);
// Admins who only run the club are left out everywhere, so they have no name to show.
const crew = () => members.filter(m => m.takes_part), inCrew = id => !!member(id)?.takes_part, who = id => !inCrew(id) ? '' : id === me.id ? 'You' : member(id).name;
const pickedBy = b => { const w = who(b.added_by); return !w ? '' : w === 'You' ? 'Your recommendation' : `Recommended by ${esc(w)}` };
const av = m => `<span class="av" style="background:${esc(m?.colour || '#566769')}">${esc((m?.name || '?').trim()[0].toUpperCase())}${m?.avatar ? `<img data-photo="${esc(m.avatar)}.jpg" alt="">` : ''}</span>`;
const num = i => { const v = parseInt($(i).value, 10); return Number.isFinite(v) ? v : null }, txt = i => $(i).value.trim() || null;

/* ---------- covers and spines ---------- */
// Each colour set is background, lettering, accent. Books take turns, so neighbours on the shelf differ.
const PAL = [['#1f4e6b', '#f2f8fb', '#7fb4d1'], ['#e9a066', '#33190a', '#fbe0c4'], ['#a9cfe2', '#10303f', '#f4fafc'], ['#8a1f3c', '#fdeff2', '#d9738d'], ['#6d6a9c', '#f7f6fd', '#c3c0e6'], ['#dbe7ed', '#15303f', '#6fa5c2'], ['#14263a', '#eaf2f8', '#e9a066'], ['#557a72', '#f4faf7', '#b5d3c8'], ['#f3c9c0', '#4a1a22', '#c9506a']];
const ART = [
  a => `<circle cx="88" cy="112" r="54" fill="${a}"/>`,
  a => `<circle cx="44" cy="112" r="32" fill="${a}"/><circle cx="76" cy="112" r="32" fill="${a}" opacity=".55"/>`,
  a => `<path d="M0 180V118q30-26 60 0t60 0v62z" fill="${a}"/><path d="M0 180v-34q30-26 60 0t60 0v34z" fill="${a}" opacity=".5"/>`,
  a => `<g fill="none" stroke="${a}" stroke-width="7"><circle cx="0" cy="180" r="38"/><circle cx="0" cy="180" r="60"/><circle cx="0" cy="180" r="82"/></g>`,
  a => `<path d="M0 180 120 74v106z" fill="${a}"/>`,
  a => [0, 1, 2, 3].map(y => [0, 1, 2, 3].map(x => `<circle cx="${21 + x * 26}" cy="${80 + y * 22}" r="${3 + (x + y) * 1.1}" fill="${a}"/>`).join('')).join('')];
const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const look = b => { const h = hash(b.title); return { p: PAL[(b.tone ?? books.length) % 9], m: ART[(h >>> 5) % 6], w: 44 + (h >>> 3) % 4 * 4, h: 168 + (h >>> 7) % 4 * 8 } };
const cover = (b, id) => {
  const l = look(b), [bg, ink, ac] = l.p, tag = id ? 'button' : 'div';
  // The drawn cover sits underneath, so it still shows if a photo fails to load.
  return `<${tag} class="cover ${b.title.length > 19 ? 'long' : ''}" ${id ? `data-book="${id}" aria-label="${esc(b.title)} by ${esc(b.author)}"` : ''} style="background:${bg};color:${ink}"><svg viewBox="0 0 120 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${l.m(ac)}</svg><i>${esc(b.title)}</i><u>${esc(b.author)}</u>${b.cover_url ? `<img src="${esc(b.cover_url)}" alt="" loading="lazy">` : ''}</${tag}>`;
};
document.addEventListener('error', e => { if (e.target.matches?.('.cover img,.hits img,.av img[src]')) e.target.remove() }, true);
// Sizes each title so all of it fits on the spine: one line if it can, otherwise two.
const spine = (b, n = '') => {
  const l = look(b), room = l.h - 26 - (n ? 30 : 0), size = c => room / (c * .56), one = size(b.title.length), long = Math.max(...b.title.split(' ').map(w => w.length)), two = one < 13;
  const fs = Math.max(9, two ? Math.min(14, size(Math.max(long, b.title.length * .62))) : Math.min(16, one)), w = two ? Math.max(54, l.w) : l.w;
  return `<div class="slot"><button class="spine" data-book="${b.id}" aria-label="${esc(b.title)} by ${esc(b.author)}" style="width:${w}px;height:${l.h}px;background-color:${l.p[0]};color:${l.p[1]}"><span style="font-size:${fs.toFixed(1)}px;height:${room}px">${esc(b.title)}</span>${n ? `<em>${n}</em>` : ''}</button></div>`;
};
const face = b => `<div class="slot">${cover(b, b.id)}</div>`;

/* ---------- reading progress ---------- */
const ED = { hardback: 'Hardback', paperback: 'Paperback', kindle: 'Kindle' };
// Total for an edition: pages in print, or 100 on Kindle, which shows its own percentage.
const total = (b, f) => f === 'kindle' ? 100 : b[f + '_pages'] || 0;
const prog = (b, id = me.id) => progress.find(p => p.book_id === b.id && p.member_id === id);
const frac = (b, p) => { if (!p) return 0; const t = total(b, p.format); return Math.min(1, t && p.page != null ? p.page / t : p.carried) };
const pct = (b, p) => { const x = frac(b, p); return x >= .9999 ? 100 : Math.min(99, Math.round(x * 100)) };
const pageOf = (b, p) => { const t = total(b, p.format); return p.page != null ? Math.min(p.page, t || p.page) : Math.round(p.carried * t) };
const myFormat = b => prog(b)?.format || store.get('rsr-format') || 'paperback';
async function saveProgress(b, format, page, carried) {
  const row = { book_id: b.id, member_id: me.id, format, page, carried: Math.max(0, Math.min(1, carried)), updated_at: new Date().toISOString() };
  // Show the change at once, then save. If saving fails, put things back.
  const before = progress; progress = progress.filter(p => !(p.book_id === b.id && p.member_id === me.id)).concat(row);
  store.set('rsr-format', format); draw(); if (openBook === b.id && $('pg')) drawProgress(b);
  try { ok(await db.from('progress').upsert(row)) } catch (e) { progress = before; draw(); if (openBook === b.id && $('pg')) drawProgress(b); throw e }
}
const together = b => { const L = crew().map(m => pct(b, prog(b, m.id))); return L.length ? Math.round(L.reduce((x, y) => x + y, 0) / L.length) : 0 };
const status = b => {
  if (!me.takes_part) return `The club is ${together(b)}% through on average.`;
  const p = prog(b); if (!p || (!frac(b, p) && total(b, p.format))) return 'You haven’t started yet.';
  if (p.format === 'kindle') return `You’re ${pct(b, p)}% through on Kindle.`;
  const t = total(b, p.format), e = ED[p.format].toLowerCase();
  return t ? `You’re on page ${pageOf(b, p)} of ${t} in ${e}, ${pct(b, p)}% through.` : `Add the number of pages in the ${e} to track your progress.`;
};

/* ---------- meet-ups and when reviews open ---------- */
const nextMeet = () => meetups.filter(m => new Date(m.starts_at) > Date.now() - 6 * 36e5).sort((a, b) => a.starts_at < b.starts_at ? -1 : 1)[0];
const londonDate = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const meetFor = b => meetups.filter(m => m.book_id === b.id).sort((a, c) => a.starts_at < c.starts_at ? -1 : 1)[0];
// The database enforces this same rule; here it only decides what to say.
const revealed = b => {
  const m = meetFor(b), how = rules.reviews_open || 'day'; if (how === 'now') return true; if (!m) return b.status === 'read';
  const day = londonDate(m.starts_at), today = londonDate(Date.now()); return how === 'start' ? new Date(m.starts_at) <= Date.now() : how === 'after' ? day < today : day <= today;
};
// "on Friday 29 January", or the general rule when no date is set.
const opensOn = (m, o) => {
  const how = rules.reviews_open || 'day'; if (!m) return { start: 'when the meet-up starts', after: 'the day after you meet' }[how] || 'on the day you meet';
  return 'on ' + fmtDay(how === 'after' ? +new Date(m.starts_at) + DAY : m.starts_at, o) + (how === 'start' ? ' at ' + fmtTime(m.starts_at) : '');
};

/* ---------- loading ---------- */
async function load() {
  const all = t => db.from(t).select('*');
  const [m, b, r, p, mt, rs, iv, ph, bs, ms] = (await Promise.all([all('members').order('created_at'), all('books').order('created_at', { ascending: false }), all('reviews').order('created_at'), all('progress'), all('meetups'), all('rsvps'), all('invites').order('expires_at', { ascending: false }), all('photos').order('created_at'), db.rpc('book_scores'), db.rpc('member_scores')])).map(ok);
  const opt = q => q.then(r => r.error ? null : r.data, () => null);
  const X = await Promise.all([opt(all('poll_dates').order('starts_at')), opt(all('poll_votes')), opt(all('questions').order('created_at')), opt(all('notes')), opt(all('bring_items').order('created_at')), opt(all('already_read')), opt(all('wines').order('created_at')), opt(all('wine_scores')), opt(db.rpc('waiting_counts'))]);
  { const r = await opt(all('settings')); canSet = !!r?.length; if (canSet) rules = r[0] }
  canMail = !!await opt(db.rpc('can_email_invites'));
  extras = X.every(Boolean); [dates, votes, questions, notes, items, haveRead, wines, sips] = X.map(x => x || []); waiting = Object.fromEntries((X[8] || []).map(x => [x.book_id, x]));
  dates = dates.filter(d => new Date(d.starts_at) > Date.now());
  members = m; books = b; reviews = r; progress = p; meetups = mt; rsvps = rs; invites = iv; photos = ph;
  [...books].reverse().forEach((x, i) => x.tone = i);
  bookScores = Object.fromEntries(bs.map(x => [x.book_id, x])); memberScores = Object.fromEntries(ms.map(x => [x.member_id, x]));
  me = members.find(x => x.id === user.id) || null;
  if (me && !me.takes_part) { const other = x => x.member_id !== me.id; reviews = reviews.filter(other); progress = progress.filter(other); rsvps = rsvps.filter(other); votes = votes.filter(other); notes = notes.filter(other); haveRead = haveRead.filter(other); sips = sips.filter(other) }
}
const refresh = async () => { await load(); if (!me) return enter(); draw() };

/* ---------- main screens ---------- */
const avg = b => { const s = bookScores[b.id]; return s?.average == null ? null : +s.average };
const readBy = b => haveRead.filter(x => x.book_id === b.id && inCrew(x.member_id)).map(x => x.member_id);
const skipping = () => extras && rules.skip_read;
const odds = () => {
  const all = by('rec'), R = all.filter(b => !skipping() || !readBy(b).length), w = {};
  R.forEach(b => { const n = books.filter(x => x.status !== 'rec' && x.added_by === b.added_by).length, k = R.filter(x => x.added_by === b.added_by).length; w[b.id] = rules.fair_odds ? 1 / (n + 1) / k : 1 });
  const T = Object.values(w).reduce((a, b) => a + b, 0); return all.map(b => ({ b, p: (w[b.id] || 0) / (T || 1) }));
};
const newest = (a, b) => (b.finished_on || '').localeCompare(a.finished_on || '') || (b.created_at || '').localeCompare(a.created_at || '');
function drawCase() {
  const q = $('find').value.toLowerCase(), o = $('sort').value, R = by('read');
  const L = R.filter(b => (b.title + ' ' + b.author).toLowerCase().includes(q));
  L.sort(o === 'score' ? (a, b) => (avg(b) ?? -1) - (avg(a) ?? -1) : o === 'title' ? (a, b) => a.title.localeCompare(b.title) : newest);
  $('case').innerHTML = L.map((b, i) => $('view').value === 'all' || i % 4 === 0 ? face(b) : spine(b, avg(b) == null ? '' : f1(avg(b)))).join('') || (R.length ? '<p class="none">No books match. Try another title or author.</p>' : '<div class="empty"><p>This is where finished books will stand. Add some the club has already read.</p><button class="btn" data-add="read">Add a book</button></div>');
}
function drawSettings() {
  $('fair')?.closest('label').remove();
  if (!$('gear')) $('mode').insertAdjacentHTML('beforebegin', '<button id="gear" aria-label="Club settings"><svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.3"/><circle cx="9" cy="17" r="2.3"/></svg></button>');
  if (!$('settings')) $('stats').insertAdjacentHTML('afterend', '<section id="settings"><div class="wrap"><h1>Settings</h1><p class="pale" style="margin-top:6px">Only admins can see this page. Changes apply to everyone.</p><div id="setbody" style="max-width:640px;margin-top:18px;display:grid;gap:18px"></div></div></section>');
  const on = me.is_admin && canSet; $('gear').hidden = !on; $('gear').classList.toggle('on', tab === 'settings');
  if (!on) { $('setbody').innerHTML = ''; if (tab === 'settings') tab = 'shelf'; return }
  const row = (k, t, d) => `<label class="setting"><span><b>${t}</b><small class="soft">${d}</small></span><input type="checkbox" class="switch" id="set-${k}" data-rule="${k}" ${rules[k] ? 'checked' : ''}></label>`;
  const pickRow = (k, t, d, o) => `<div class="setting"><span><b id="lb-${k}">${t}</b><small class="soft">${d}</small></span><select id="set-${k}" data-rule="${k}" aria-labelledby="lb-${k}">${o.map(([v, l]) => `<option value="${v}" ${String(rules[k]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`, more = 'plan_meetups' in rules;
  $('setbody').innerHTML = `<div class="sheet"><h2>Next read</h2>${row('fair_odds', 'Better odds for members picked least often', 'Gives everyone a fair turn when the picker chooses a book.')}${extras ? row('skip_read', 'Skip books someone has already read', 'Leaves out any book a member has marked as already read.') : ''}</div>${more ? `
  <div class="sheet"><h2>Meet-ups</h2>${pickRow('plan_meetups', 'Who can plan meet-ups', 'Set, move or cancel them. Anyone can still suggest and vote on dates.', [['everyone', 'Everyone'], ['admins', 'Admins only']])}</div>
  <div class="sheet"><h2>Reviews</h2>${pickRow('reviews_open', 'When reviews open', 'Covers reviews, scores and discussion questions.', [['day', 'On the day'], ['start', 'When it starts'], ['after', 'The day after'], ['now', 'Straight away']])}</div>
  <div class="sheet"><h2>Invites</h2>${pickRow('invite_days', 'How long links last', 'Applies to new invites, not ones already sent.', [...new Set([3, 7, 14, 30, 60, inviteDays()])].sort((a, b) => a - b).map(n => [n, count(n, 'day')]))}</div>` : ''}`;
}
function draw() {
  drawSettings();
  $('gate').hidden = $('wait').hidden = true; $('app').hidden = false;
  document.querySelectorAll('main section').forEach(s => s.classList.toggle('on', s.id === tab));
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  { const h = av(me).replace(/^<span[^>]*>|<\/span>$/g, ''); if ($('me').dataset.h !== h) { $('me').innerHTML = h; $('me').dataset.h = h } $('me').style.background = me.colour }
  const c = current(), m = nextMeet(), days = m && Math.round((new Date(localDate(new Date(m.starts_at)) + 'T00:00') - new Date(localDate(new Date()) + 'T00:00')) / DAY);
  const when = !m ? 'No meet-up is planned yet.' : `We meet ${days <= 0 ? 'today at ' + fmtTime(m.starts_at) : days === 1 ? 'tomorrow at ' + fmtTime(m.starts_at) : `in ${days} days, on ${fmtDay(m.starts_at)}`}.`;
  $('now').innerHTML = c ? `${cover(c, c.id)}<div><p class="pale">We’re reading</p><h1>${esc(c.title)}</h1><p>${esc(c.author)}</p><div class="meter"><b style="width:${me.takes_part ? pct(c, prog(c)) : together(c)}%"></b></div><p class="soft"><small>${status(c)} ${when}</small></p><div class="row"><button class="btn" data-book="${c.id}">${me.takes_part ? 'Update progress' : 'See progress'}</button></div></div>`
    : `<div style="grid-column:1/-1"><h1>Time for a new book</h1><p class="pale">Pick the next read from everyone’s recommendations. ${m ? when : ''}</p><div><button class="btn" data-tab="next">Choose a book</button></div></div>`;
  const scored = by('read').filter(b => avg(b) != null), top = [...scored].sort((a, b) => avg(b) - avg(a))[0];
  $('stat').textContent = top ? `${count(by('read').length, 'book')}. Our favourite so far is ${top.title}, on ${f1(avg(top))} out of 10.` : by('read').length ? count(by('read').length, 'book') + ' so far.' : '';
  drawCase();

  const O = odds(), can = O.filter(o => o.p > 0);
  $('recn').textContent = O.length ? `${count(O.length, 'recommendation is', 'recommendations are')} on the shelf. ${can.length ? 'Spin for one, or add yours first.' : 'Someone has already read every one, so add another.'}` : 'Everyone can add books here, then spin to pick one.';
  $('spin').disabled = !can.length;
  $('recase').innerHTML = can.map(o => spine(o.b)).join('') || '<div class="empty"><p>' + (O.length ? 'Someone has already read these.' : 'The shelf is empty. Recommend the first book.') + '</p><button class="btn" data-add="rec">Recommend a book</button></div>';
  $('recs').innerHTML = O.map(({ b, p }) => `<div>${cover(b, b.id)}<span><b>${esc(b.title)}</b><br><span class="pale">${[pickedBy(b), esc(b.why)].filter(Boolean).join(': ')}${readBy(b).length ? `<br>Already read by ${readBy(b).map(i => i === me.id ? 'you' : esc(who(i))).join(', ')}` : ''}</span></span><b>${p ? Math.round(p * 100) + '%' : 'Skipped'}</b></div>`).join('') + (O.length ? '<p class="pale" style="padding-top:12px"><small>The percentage is each book’s chance of being picked.</small></p>' : '');

  drawMeet(m, c); if (extras) drawPlans(m); drawPeople(); drawStats(); fillPhotos(document, '.av img');
  if (back) { scrollTo(0, back.y); back = null }
}
function drawMeet(m, c) {
  const b = m && book(m.book_id), f = $('mform');
  f.hidden = !canPlan(); $('mhead').textContent = m ? 'Change the plan' : 'Plan the next date'; $('mdate').min = localDate(new Date());
  $('mcancel').hidden = !m || !(m.created_by === me.id || me.is_admin); $('mcancel').textContent = 'Cancel meet-up'; delete $('mcancel').dataset.sure;
  if (!f.contains(document.activeElement)) {
    const d = m && new Date(m.starts_at); f.dataset.id = m?.id || '';
    $('mdate').value = d ? localDate(d) : ''; $('mtime').value = d ? d.toTimeString().slice(0, 5) : '19:30'; $('mplace').value = m?.place || ''; $('mnote').value = m?.note || '';
  }
  if (!m) $('card').innerHTML = '<h2>No date yet</h2><p class="soft" style="margin-top:8px">' + (canPlan() ? 'Set a date and everyone can reply and add it to their calendar.' : 'An admin will set the date. You can suggest some below.') + (rules.reviews_open === 'now' ? '' : ` Reviews open ${opensOn()}.`) + '</p>';
  else {
    const mine = rsvps.find(r => r.meetup_id === m.id && r.member_id === me.id)?.reply, L = { going: 'Going', maybe: 'Maybe', no: 'Can’t go' };
    const g = d => new Date(d).toISOString().replace(/[-:]|\.\d+/g, ''), end = +new Date(m.starts_at) + 2 * 36e5;
    const q = new URLSearchParams({ action: 'TEMPLATE', text: 'Read Sip Repeat' + (b ? ': ' + b.title : ''), dates: g(m.starts_at) + '/' + g(end), location: m.place, details: m.note });
    $('card').innerHTML = `<div class="when"><div class="leaf"><b>${fmtDay(m.starts_at, { month: 'long' })}</b><strong>${new Date(m.starts_at).getDate()}</strong><span>${fmtDay(m.starts_at, { weekday: 'long' })}</span></div><div><h2>${b ? esc(b.title) : 'Book to be picked'}</h2><p>${fmtTime(m.starts_at)}</p><p>${esc(m.place)}</p>${who(m.host_id) ? `<p class="soft">${m.host_id === me.id ? 'You’re hosting' : 'Hosted by ' + esc(who(m.host_id))}</p>` : ''}</div></div>${m.note ? `<p class="soft">${esc(m.note)}</p>` : ''}
    <div class="row" style="margin:18px 0"><button class="btn" data-ics="${m.id}">Add to calendar</button><a class="btn alt" target="_blank" rel="noopener" href="https://calendar.google.com/calendar/render?${esc(q)}">Google Calendar</a>${londonDate(m.starts_at) <= londonDate(Date.now()) ? `<button class="btn alt" data-album="${m.id}">${extras ? 'Photos and wine' : 'Photos'}</button>` : ''}</div>
    ${me.takes_part ? `<h3>Can you make it?</h3><div class="seg">${Object.keys(L).map(k => `<button data-rsvp="${k}" data-meet="${m.id}" aria-pressed="${mine === k}">${L[k]}</button>`).join('')}</div>` : '<h3>Who’s coming</h3>'}
    ${crew().map(x => `<div class="who">${av(x)}<span>${esc(who(x.id))}</span><span class="soft">${L[rsvps.find(r => r.meetup_id === m.id && r.member_id === x.id)?.reply] || 'No reply yet'}</span></div>`).join('')}`;
  }
  const past = meetups.filter(x => x !== m && new Date(x.starts_at) < Date.now()).sort((a, b) => a.starts_at < b.starts_at ? 1 : -1);
  $('past').innerHTML = past.length ? '<h2 style="margin-bottom:8px">Past meet-ups</h2>' + past.map(x => { const P = photosOf(x.id); return `<button class="meetrow" data-album="${x.id}"><span><b>${esc(book(x.book_id)?.title || 'Book club')}</b><br><span class="pale">${fmtDay(x.starts_at, { day: 'numeric', month: 'long', year: 'numeric' })}, ${esc(x.place)}</span><br><u>${[P.length ? count(P.length, 'photo') : 'Add photos', extras && (n => n ? count(n, 'drink') : 'add wine')(wines.filter(w => w.meetup_id === x.id).length)].filter(Boolean).join(', ')}</u></span><span class="strip">${P.slice(0, 3).map(p => `<img data-photo="${esc(p.path)}_t.jpg" alt="">`).join('')}</span></button>` }).join('') : '';
  if (tab === 'meet') fillPhotos($('past'));
}

/* ---------- stats ---------- */
const bar = (label, share, value) => `<div class="prog"><span>${esc(label)}</span><i><b style="width:${Math.round(share * 100)}%"></b></i><b>${esc(value)}</b></div>`;
const mean = L => L.reduce((a, b) => a + b, 0) / L.length;
const tally = (L, key) => { const m = new Map(); L.forEach(x => { const k = key(x); if (k) m.set(k, (m.get(k) || []).concat(x)) }); return [...m] };
function drawStats() {
  const R = by('read').sort(newest), years = [...new Set(R.map(b => b.finished_on.slice(0, 4)))], y = years.includes($('syear').value) ? $('syear').value : '';
  $('syear').innerHTML = '<option value="">All years</option>' + years.map(v => `<option ${v === y ? 'selected' : ''}>${v}</option>`).join(''); $('syear').hidden = years.length < 2;
  const L = R.filter(b => !y || b.finished_on.startsWith(y)), S = L.filter(b => avg(b) != null);
  if (!L.length) return void ($('sbody').innerHTML = '<div class="sheet" style="margin-top:22px"><h2>Nothing to count yet</h2><p class="soft" style="margin:8px 0 16px">Stats appear once the club has finished a book. You can add books you’ve already read, with the date you finished them.</p><button class="btn" data-add="read">Add a book</button></div>');
  const len = b => b.paperback_pages || b.hardback_pages || 0, pagesRead = L.reduce((t, b) => t + len(b), 0), noLen = L.filter(b => !len(b)).length;
  const met = meetups.filter(m => new Date(m.starts_at) < Date.now() && (!y || londonDate(m.starts_at).startsWith(y))).length;
  const ids = new Set(S.map(b => b.id)), rv = reviews.filter(r => ids.has(r.book_id)), rank = [...S].sort((a, b) => avg(b) - avg(a));
  const gap = b => { const s = rv.filter(r => r.book_id === b.id).map(r => r.score); return s.length > 1 ? Math.max(...s) - Math.min(...s) : 0 };
  const split = [...S].sort((a, b) => gap(b) - gap(a))[0], long = [...L].sort((a, b) => len(b) - len(a))[0], H = [];
  if (rank.length) H.push([rank[0], 'Our favourite', `${f1(avg(rank[0]))} out of 10`]);
  if (rank.length > 1) H.push([rank.at(-1), 'Our least favourite', `${f1(avg(rank.at(-1)))} out of 10`]);
  if (split && gap(split) > 1) { const s = rv.filter(r => r.book_id === split.id).map(r => r.score); H.push([split, 'Split the room', `Scores from ${Math.min(...s)} to ${Math.max(...s)}`]) }
  if (long && len(long)) H.push([long, 'Longest read', `${len(long)} pages`]);
  const picks = tally(S, b => inCrew(b.added_by) && b.added_by).map(([id, bs]) => [who(id), mean(bs.map(avg)), bs.length]).sort((a, b) => b[1] - a[1]);
  const given = tally(rv, r => r.member_id).map(([id, rs]) => [who(id), mean(rs.map(r => r.score))]).sort((a, b) => b[1] - a[1]);
  const genres = tally(L, b => b.genre).map(([g, bs]) => [g, bs.length]).sort((a, b) => b[1] - a[1]).slice(0, 8), perYear = tally(R, b => b.finished_on.slice(0, 4)).map(([k, bs]) => [k, bs.length]), top = A => Math.max(...A.map(x => x[1]));
  const box = (t, note, rows) => rows ? `<div class="sheet"><h2>${t}</h2><p class="soft" style="margin:4px 0 10px">${note}</p>${rows}</div>` : '';
  const yr = y || years[0], inYear = new Set(meetups.filter(m => !y || londonDate(m.starts_at).startsWith(y)).map(m => m.id)), best = wines.filter(w => inYear.has(w.meetup_id) && wineAvg(w) != null).sort((a, b) => wineAvg(b) - wineAvg(a)).slice(0, 5);
  $('sbody').innerHTML = `${extras ? `<div class="sheet banner"><div><h2>Our ${yr} in review</h2><p class="soft">The year’s books, best score and toughest critic in one picture to share.</p></div><button class="btn" data-year="${yr}">See ${yr}</button></div>` : ''}<div class="figs"><div><b>${L.length}</b>${L.length === 1 ? 'book read' : 'books read'}</div>${pagesRead ? `<div><b>${pagesRead.toLocaleString('en-GB')}</b>pages${noLen ? `<br><small class="pale">${count(noLen, 'book has', 'books have')} no page count</small>` : ''}</div>` : ''}${S.length ? `<div><b>${f1(mean(S.map(avg)))}</b>average score</div>` : ''}<div><b>${met}</b>${met === 1 ? 'meet-up' : 'meet-ups'}</div></div>
  <div class="two"><div class="sheet"><h2 style="margin-bottom:12px">Every book we’ve read</h2>${L.map(b => { const a = avg(b), mt = meetFor(b); return `<button class="bk" data-book="${b.id}" aria-label="${esc(b.title)}">${cover(b)}<span><b>${esc(b.title)}</b><br><small class="soft">${esc(b.author)}. Finished ${fmtDay(b.finished_on, { month: 'long', year: 'numeric' })}${!who(b.added_by) ? '' : b.added_by === me.id ? ', your pick' : ', ' + esc(who(b.added_by)) + '’s pick'}${a == null ? `. ${!revealed(b) && mt ? 'Scores open ' + opensOn(mt, { day: 'numeric', month: 'long' }) : 'No scores yet'}` : ''}</small></span><strong>${a == null ? '–' : f1(a)}</strong><i><b style="width:${(a || 0) * 10}%"></b></i></button>` }).join('')}</div>
  <div style="display:grid;gap:22px">${H.length ? `<div class="sheet"><h2 style="margin-bottom:14px">Highlights</h2><div class="hl">${H.map(([b, t, v]) => `<div>${cover(b, b.id)}<span><small class="soft">${t}</small><br><b>${esc(b.title)}</b><br>${v}</span></div>`).join('')}</div></div>` : ''}
  ${box('Whose picks score best', 'Average club score for the books each person recommended.', picks.map(([n, v]) => bar(n, v / 10, f1(v))).join(''))}
  ${box('Who’s the toughest critic?', 'Average score each person gives, most generous first.', given.map(([n, v]) => bar(n, v / 10, f1(v))).join(''))}
  ${box('Best sips', 'Our top drinks, by average score.', best.map(w => bar(w.name, wineAvg(w) / 10, f1(wineAvg(w)))).join(''))}
  ${box('What we read', 'Books by genre.', genres.map(([n, v]) => bar(n, v / top(genres), v)).join(''))}
  ${!y && perYear.length > 1 ? box('Books each year', 'By the date we finished them.', perYear.map(([n, v]) => bar(n, v / top(perYear), v)).join('')) : ''}</div></div>`;
}
const inviteUrl = i => HOME + '?invite=' + i.token;
function drawPeople() {
  const line = m => { const s = memberScores[m.id]; return `<div class="who">${av(m)}<div><b>${esc(m.name)}</b>${m.id === me.id ? ' (you)' : ''}${m.is_admin ? ' <small class="soft">admin</small>' : ''}<br><small class="soft">${m.takes_part ? `${count(+(s?.reviews || 0), 'review')}, ${count(by('rec').filter(b => b.added_by === m.id).length, 'recommendation')}` : 'Runs the club'}</small></div><span>${s?.average != null ? `<b>${f1(s.average)}</b> <small class="soft">avg score</small>` : ''}${me.is_admin && m.id !== me.id ? ` <button class="link" data-manage="${m.id}">Manage</button>` : ''}</span></div>` };
  const off = members.filter(m => !m.takes_part);
  $('mem').innerHTML = (crew().map(line).join('') || '<p class="soft">No one’s here yet. Create an invite link for your first member.</p>') + (me.is_admin && off.length ? `<div class="det" style="margin-top:14px;gap:0"><p class="soft"><small>Not taking part. Only admins see this.</small></p>${off.map(line).join('')}</div>` : '');
  const state = i => i.used_at ? 2 : new Date(i.expires_at) < Date.now() ? 1 : 0, sent = [...invites].sort((a, b) => state(a) - state(b)), waiting = sent.filter(i => state(i) === 0).length;
  if (!$('invd')) $('inv').insertAdjacentHTML('beforebegin', '<div class="sheet" id="invd"></div>');
  $('invd').hidden = !me.is_admin || !sent.length;
  $('invd').innerHTML = `<h2>Invited</h2><p class="soft" style="margin:4px 0 6px">${waiting ? `${count(waiting, 'person hasn’t', 'people haven’t')} joined yet.` : 'Everyone you’ve invited has joined, or their link has expired.'}</p>` + sent.map(i => {
    const st = state(i), day = d => fmtDay(d, { day: 'numeric', month: 'long' });
    return `<div class="invite"><div><b>${esc(i.label)}</b>${i.as_admin ? ' <small class="soft">admin</small>' : ''}<br><small class="soft">${st === 2 ? 'Joined ' + day(i.used_at) : st === 1 ? 'Link expired ' + day(i.expires_at) : 'Waiting. Link works until ' + day(i.expires_at)}${i.emailed_to ? `<br>Emailed to ${esc(i.emailed_to)} on ${day(i.emailed_at)}` : ''}</small></div>${st === 2 ? '' : `<div class="row">${st ? '' : `<button class="btn alt" data-copy="${esc(i.token)}">Copy link</button>${canMail ? `<button class="btn alt" data-mailinvite="${esc(i.token)}">${i.emailed_to ? 'Email again' : 'Email link'}</button>` : ''}`}<button class="btn alt stop" data-uninvite="${esc(i.token)}">${st ? 'Remove' : 'Cancel'}</button></div>`}</div>`;
  }).join('');
  $('inv').innerHTML = me.is_admin ? `<h2>Invite someone</h2><p class="soft">Each link works once, for one person, and lasts ${count(inviteDays(), 'day')}.</p><form class="form" id="iform"><label>Who’s it for?<input id="ilabel" required maxlength="80" placeholder="Their name" autocomplete="off"></label>${canMail ? '<label>Their email (optional)<input type="email" id="imail" maxlength="254" autocomplete="off"></label><small class="soft">Add it to send them the link now. Leave it empty to copy the link and send it yourself.</small>' : ''}<label class="tick"><input type="checkbox" id="iadmin">Make them an admin</label><button class="btn">Create invite</button></form>`
    : `<h2>Inviting people</h2><p class="soft">${esc(crew().find(m => m.is_admin)?.name || 'The club admin')} can send invite links.</p>`;
}

/* ---------- book page ---------- */
const D = $('dlg'), CLOSE = '<button class="x close" data-x aria-label="Close"><svg viewBox="0 0 24 24"><path d="M4 4l16 16M20 4 4 20"/></svg></button>';
const show = h => { D.innerHTML = `<div class="in">${h}</div>`; if (!D.open) D.showModal(); D.scrollTop = 0; fillPhotos(D, '.av img') };
let part = null;
function showBook(id, want) {
  const b = book(id); if (!b) return D.close();
  const live = b.status === 'now', tabs = live ? { reading: 'Reading', notes: 'Notes', questions: 'Questions', reviews: 'Reviews' } : { reviews: 'Reviews', notes: 'Notes', questions: 'Questions', about: 'About' };
  part = want || (openBook === id && D.open && tabs[part] ? part : Object.keys(tabs)[0]); openBook = id;
  const mine = reviews.find(r => r.book_id === id && r.member_id === me.id), others = reviews.filter(r => r.book_id === id && r.member_id !== me.id);
  const s = bookScores[id], n = +(s?.reviews || 0) - (mine ? 1 : 0), open = revealed(b), a = avg(b), mt = meetFor(b); rate = mine?.score || 0;
  const rm = b.added_by === me.id || me.is_admin ? `<button type="button" class="btn alt" data-del="${id}">Remove book</button>` : '';
  const f = [['Hardback', b.hardback_pages && b.hardback_pages + ' pages'], ['Paperback', b.paperback_pages && b.paperback_pages + ' pages'], ['First published', b.first_published], ['Genre', b.genre]].filter(x => x[1]);
  const about = `<div class="det"><div class="row" style="justify-content:space-between"><h3>About this book</h3><button class="x" data-edit="${id}">${f.length || b.about ? 'Edit details' : 'Add details'}</button></div>${b.about ? `<p>${esc(b.about)}</p>` : ''}${f.length ? `<dl>${f.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}${!f.length && !b.about ? '<p class="soft">No details yet. Anyone in the club can add them.</p>' : ''}${who(b.edited_by) ? `<small class="soft">Last edited by ${b.edited_by === me.id ? 'you' : esc(who(b.edited_by))}</small>` : ''}</div>`;
  const top = `${CLOSE}<div class="top">${cover(b)}<div><h2>${esc(b.title)}</h2><p>${esc(b.author)}</p><p class="soft">${pickedBy(b)}</p>${a != null ? `<p class="big">${f1(a)} <small>out of 10, from ${count(+s.reviews, 'review')}</small></p>` : ''}</div></div>`;
  if (b.status === 'rec') {
    const rb = readBy(b), me2 = rb.includes(me.id);
    return show(`${top}${b.why ? `<p>${esc(b.why)}</p>` : ''}${rb.length ? `<p class="hide">Already read by ${rb.map(i => i === me.id ? 'you' : esc(who(i))).join(', ')}.</p>` : ''}<div class="row"><button class="btn" data-choose="${id}">Make this our next read</button>${extras && me.takes_part ? `<button class="btn alt" data-haveread="${id}" aria-pressed="${me2}">${me2 ? 'I haven’t read it' : 'I’ve already read it'}</button>` : ''}${rm}</div>${about}`);
  }
  const P = {
    reading: () => `<div><h3 style="margin-bottom:8px">How far along are we?</h3><div id="pg"></div><div id="mine"></div></div><div class="det"><h3>Finished with this one?</h3><div class="row"><button type="button" class="btn alt" data-status="read" data-id="${id}">Move to finished books</button><button type="button" class="btn alt" data-status="rec" data-id="${id}">Put back in recommendations</button></div></div>${about}`,
    notes: () => notesPart(b), questions: () => questionsPart(b), about: () => about + (rm ? `<div class="row">${rm}</div>` : ''),
    reviews: () => (me.takes_part ? `<form class="form" id="rf"><h3>${mine ? 'Your review' : live ? 'Finished it? Add your review' : 'Add your review'}</h3><fieldset class="score"><legend>Score out of 10</legend>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(k => `<button type="button" data-s="${k}" aria-pressed="${k === rate}" class="${k === rate ? 'on' : ''}">${k}</button>`).join('')}</fieldset><label>What did you think?<textarea id="rt" rows="3" maxlength="4000">${esc(mine?.body)}</textarea></label><div class="row"><button class="btn">${mine ? 'Update review' : 'Post review'}</button></div></form>` : '')
      + (open ? (others.length ? `<div><h3 style="margin-bottom:12px">What the club said</h3>${others.map(r => `<div class="rev">${av(member(r.member_id))}<b>${esc(who(r.member_id))}</b><strong>${r.score}</strong>${r.body ? `<p>${esc(r.body)}</p>` : ''}</div>`).join('')}</div>` : '<p class="hide">No one else has reviewed this yet.</p>')
      : `<p class="hide"><b>Everyone’s reviews open ${opensOn(mt)}.</b> ${n ? count(n, me.takes_part ? 'other member has' : 'member has', me.takes_part ? 'other members have' : 'members have') + ' posted so far.' : 'No one else has posted yet.'} ${mt ? 'Scores stay hidden until then too.' : 'Set a meet-up date to choose when.'}</p>`)
  };
  show(top + (extras ? `<div class="seg" style="margin:0" role="group" aria-label="Book sections">${Object.keys(tabs).map(k => `<button type="button" data-part2="${k}" aria-pressed="${k === part}">${tabs[k]}</button>`).join('')}</div>${P[part]()}` : live ? P.reading() + P.reviews() : P.reviews() + P.about()));
  if ($('pg')) drawProgress(b);
}
function drawProgress(b) {
  const p = prog(b), fm = myFormat(b), t = total(b, fm), e = ED[fm].toLowerCase(), k = fm === 'kindle';
  $('pg').innerHTML = crew().map(m => { const x = prog(b, m.id), y = x && total(b, x.format); return `<div class="prog"><span>${esc(who(m.id))}<br><small class="soft">${x ? ED[x.format] : 'Not started'}</small></span><i><b style="width:${pct(b, x)}%"></b></i><span><b>${pct(b, x)}%</b>${x && x.format !== 'kindle' && y ? `<br><small class="soft">p. ${pageOf(b, x)} of ${y}</small>` : ''}</span></div>` }).join('');
  if (!me.takes_part) return;
  $('mine').innerHTML = `<p style="font-weight:600;margin-top:16px">Which edition are you reading?</p><div class="seg" style="margin:6px 0 0">${Object.keys(ED).map(f => `<button type="button" data-ed="${f}" aria-pressed="${f === fm}">${ED[f]}</button>`).join('')}</div>` + (t
    ? `<form id="pf" class="upd"><label>${k ? 'What percentage does your Kindle show?' : 'What page are you on?'}<span class="of"><input type="number" inputmode="numeric" id="pn" min="0" max="${t}" step="1" required value="${p ? pageOf(b, p) || '' : ''}"> ${k ? '%' : 'of ' + t}</span></label><button class="btn">${k ? 'Save progress' : 'Save page'}</button><button type="button" class="btn alt" data-done="${b.id}">I’ve finished it</button></form>`
    : `<form id="tf" class="upd"><label>How many pages are in the ${e}?<span class="of"><input type="number" inputmode="numeric" id="tn" min="1" max="9999" step="1" required> pages</span></label><button class="btn">Save page count</button></form><p class="soft" style="margin-top:8px"><small>You only need to add this once. It’s used for everyone reading the ${e}.</small></p>`);
}

/* ---------- adding, editing and looking up books ---------- */
let addTo = 'read', pic = null, picUrl = null, hits = [], findT, findN = 0;
const field = (id, label, v, extra = '') => `<label>${label}<input id="${id}" value="${esc(v)}" autocomplete="off" ${extra}></label>`;
const pages = 'type="number" inputmode="numeric" min="1" max="9999" step="1" placeholder="Optional"';
function bookForm(b) {
  const isNew = !b.id; pic = null; picUrl = b.cover_url || null; hits = [];
  show(`${CLOSE}<h2>${!isNew ? 'Edit details' : addTo === 'rec' ? 'Recommend a book' : 'Add a book we’ve read'}</h2>${isNew ? '' : '<p class="soft">Anyone in the club can edit these.</p>'}
  <form class="form" id="${isNew ? 'af' : 'ef'}"><div class="top"><div id="pv"></div><div style="gap:14px">${field('at', 'Book name', b.title, 'required maxlength="200"')}${field('aa', 'Author', b.author, 'required maxlength="200"')}</div></div>
  <div class="row"><button type="button" class="btn alt" id="lookup">Find cover and details</button></div><div id="hits" class="hits" aria-live="polite"></div>
  <div class="own"><b>Or use your own cover photo</b><label class="btn alt" id="addcv">Choose photo<input type="file" id="ai" accept="image/*" aria-label="Choose your own cover photo"></label></div>
  ${isNew && addTo === 'rec' ? '<label>Why should we read it?<textarea id="aw" rows="2" maxlength="500"></textarea></label>' : ''}
  <div class="pair">${field('ah', 'Hardback pages', b.hardback_pages, pages)}${field('ap', 'Paperback pages', b.paperback_pages, pages)}</div>
  <small class="soft">Kindle readers don’t need a page count. They enter the percentage on their Kindle.</small>
  <div class="pair">${field('ay', 'First published', b.first_published, 'type="number" inputmode="numeric" max="2200" placeholder="Year"')}${field('ag', 'Genre', b.genre, 'maxlength="80" placeholder="Optional"')}</div>
  ${(isNew ? addTo : b.status) === 'read' ? field('af-on', 'When did the club finish it?', b.finished_on, `type="date" max="${localDate(new Date())}"`) : ''}
  <label>What’s it about?<textarea id="ab" rows="3" maxlength="2000" placeholder="Optional">${esc(b.about)}</textarea></label>
  <div class="row"><button class="btn">${!isNew ? 'Save details' : addTo === 'rec' ? 'Recommend book' : 'Add to bookshelf'}</button>${isNew ? '' : `<button type="button" class="btn alt" data-back="${b.id}">Cancel</button>`}</div></form>`);
  preview();
}
const preview = () => { const v = $('pv'); if (!v) return; v.innerHTML = cover({ title: $('at').value || 'Book name', author: $('aa').value || 'Author' }); if (picUrl) { const i = new Image(); i.src = picUrl; i.alt = ''; v.firstChild.append(i) } };
const formRow = async () => {
  let cover_url = picUrl;
  if (pic) {
    const path = `${me.id}/${crypto.randomUUID()}.jpg`;
    ok(await db.storage.from('covers').upload(path, pic, { contentType: 'image/jpeg', cacheControl: '31536000' }));
    cover_url = db.storage.from('covers').getPublicUrl(path).data.publicUrl;
  }
  return { title: $('at').value.trim(), author: $('aa').value.trim(), cover_url, hardback_pages: num('ah'), paperback_pages: num('ap'), first_published: num('ay'), genre: txt('ag'), about: txt('ab'), ...($('af-on')?.value ? { finished_on: $('af-on').value } : {}) };
};
const OL = 'https://openlibrary.org';
async function lookup() {
  const t = $('at').value.trim(), a = $('aa').value.trim(), box = $('hits'), n = ++findN; if (t.length < 2) return void (box.innerHTML = '');
  box.innerHTML = '<p class="soft">Looking for that book…</p>';
  try {
    const q = new URLSearchParams({ title: t, fields: 'key,title,author_name,cover_i,first_publish_year', limit: '8' }); if (a) q.set('author', a);
    const r = await fetch(`${OL}/search.json?${q}`); if (!r.ok) throw 0; const j = await r.json(); if (n !== findN || !$('hits')) return;
    hits = (j.docs || []).filter(d => d.title && d.author_name?.length);
    box.innerHTML = hits.length ? '<p class="soft"><small>Tap the right one to fill in its details.</small></p>' + hits.map((d, i) => `<button type="button" data-hit="${i}">${+d.cover_i ? `<img src="https://covers.openlibrary.org/b/id/${+d.cover_i}-S.jpg" alt="">` : '<i></i>'}<span><b>${esc(d.title)}</b><br><small class="soft">${esc(d.author_name[0])}${d.first_publish_year ? ', ' + esc(d.first_publish_year) : ''}</small></span></button>`).join('') : '<p class="soft">Nothing found. You can type the details in yourself.</p>';
  } catch { if (n === findN && $('hits')) box.innerHTML = '<p class="soft">The book lookup isn’t available right now. You can type the details in yourself.</p>' }
}
const median = L => { if (!L.length) return null; L.sort((x, y) => x - y); return L[L.length >> 1] };
async function useHit(d) {
  ++findN; $('at').value = d.title; $('aa').value = d.author_name[0]; if (d.first_publish_year) $('ay').value = d.first_publish_year;
  if (+d.cover_i) { pic = null; picUrl = `https://covers.openlibrary.org/b/id/${+d.cover_i}-L.jpg` } preview();
  $('hits').innerHTML = '<p class="soft">Checking page counts…</p>'; let msg = 'No page counts found, so add them from your own copy.';
  try {
    if (!/^\/works\/\w+$/.test(d.key)) throw 0;
    const r = await fetch(`${OL}${d.key}/editions.json?limit=200`); if (!r.ok) throw 0; const L = ((await r.json()).entries || []).filter(e => e.number_of_pages > 30 && e.number_of_pages < 5000 && (!e.languages || e.languages.some(l => l.key === '/languages/eng')));
    const of = re => median(L.filter(e => re.test(e.physical_format || '')).map(e => e.number_of_pages)), h = of(/hard/i), p = of(/paper|softcover/i);
    if (!$('ah')) return; if (h) $('ah').value = h; if (p) $('ap').value = p; if (h || p) msg = 'Page counts are typical for each edition. Check them against your own copy.';
  } catch {} if ($('hits')) $('hits').innerHTML = `<p class="soft">${msg}</p>`;
}
async function shrink(file, w = 640, h = 960, square = false) {
  let im; try { im = await createImageBitmap(file) } catch { throw new Error('That photo couldn’t be opened. Try a JPEG or PNG.') }
  if (square) { const c = document.createElement('canvas'), n = Math.min(im.width, im.height); c.width = c.height = w; c.getContext('2d').drawImage(im, (im.width - n) / 2, (im.height - n) / 2, n, n, 0, 0, w, w); return new Promise(r => c.toBlob(r, 'image/jpeg', .88)) }
  const k = Math.min(1, w / im.width, h / im.height), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return new Promise(r => c.toBlob(r, 'image/jpeg', .85));
}

/* ---------- meet-up photos ---------- */
// Photos are private, so each one is opened with a signed link that lasts an hour.
const signed = new Map(), photosOf = id => photos.filter(p => p.meetup_id === id);
async function fillPhotos(root, sel = 'img[data-photo]') {
  const L = [...root.querySelectorAll(sel)], need = [...new Set(L.map(i => i.dataset.photo))].filter(p => !(signed.get(p)?.until > Date.now()));
  if (need.length) { const r = await db.storage.from('photos').createSignedUrls(need, 3600); (r.data || []).forEach(x => x.signedUrl && signed.set(x.path, { url: x.signedUrl, until: Date.now() + 50 * 6e4 })) }
  L.forEach(i => { const s = signed.get(i.dataset.photo); if (s && i.src !== s.url) i.src = s.url });
}
let album = null, at = 0;
function showAlbum(id) {
  const m = meetups.find(x => x.id === id); if (!m) return D.close(); album = id; const P = photosOf(id);
  show(`${CLOSE}<div><h2>${esc(book(m.book_id)?.title || 'Book club')}</h2><p class="soft">${fmtDay(m.starts_at)}, ${esc(m.place)}</p></div>
  <label class="btn" id="addph">Add photos<input type="file" id="pi" accept="image/*" multiple></label><p class="soft" id="pmsg" role="status">${P.length ? '' : 'No photos yet. Add the first ones from the night.'}</p>
  <div class="grid">${P.map((p, i) => `<button data-open="${i}" aria-label="Photo ${i + 1} of ${P.length}"><img data-photo="${esc(p.path)}_t.jpg" alt=""></button>`).join('')}</div><small class="soft">Only club members can see these.</small>${extras ? winePart(id) : ''}`);
  fillPhotos(D);
}
function showPhoto(i) {
  const P = photosOf(album); if (!P.length) return showAlbum(album); at = (i + P.length) % P.length; const p = P[at];
  show(`<div class="row" style="justify-content:space-between"><button class="x" data-album="${album}">All photos</button><span class="soft">${at + 1} of ${P.length}</span></div><div class="photo"><img data-photo="${esc(p.path)}.jpg" alt="Photo from the meet-up"></div>
  <div class="row"><button class="btn alt" data-open="${at - 1}">Previous</button><button class="btn alt" data-open="${at + 1}">Next</button>${who(p.member_id) ? `<span class="soft" style="margin-left:auto">Added by ${p.member_id === me.id ? 'you' : esc(who(p.member_id))}</span>` : ''}</div>${p.member_id === me.id || me.is_admin ? `<button class="link" style="justify-self:start" data-unphoto="${p.id}">Delete photo</button>` : ''}`);
  D.querySelector('.photo').dataset.i = at; fillPhotos(D);
}
async function addPhotos(files) {
  const id = album, L = [...files].slice(0, 30), st = db.storage.from('photos'), o = { contentType: 'image/jpeg', cacheControl: '3600' }; let done = 0, bad = 0;
  $('addph').hidden = true;
  for (const f of L) {
    if ($('pmsg')) $('pmsg').textContent = `Adding photo ${done + bad + 1} of ${L.length}…`;
    try {
      // Redrawing each photo makes it smaller and drops hidden data such as where it was taken.
      const path = `${me.id}/${crypto.randomUUID()}`, big = await shrink(f, 1600, 1600), small = await shrink(f, 480, 480);
      ok(await st.upload(path + '.jpg', big, o)); ok(await st.upload(path + '_t.jpg', small, o)); ok(await db.from('photos').insert({ meetup_id: id, path })); done++;
    } catch (e) { bad++; console.error(e) }
  }
  await refresh(); if (D.open && album === id) showAlbum(id);
  toast(done ? `${count(done, 'photo')} added${bad ? `. ${bad} couldn’t be added` : ''}` : 'Those photos couldn’t be added. Try again.');
}
let touchX = null;
D.addEventListener('touchstart', e => { touchX = e.target.closest('.photo') ? e.touches[0].clientX : null }, { passive: true });
D.addEventListener('touchend', e => { if (touchX == null) return; const dx = e.changedTouches[0].clientX - touchX; touchX = null; if (Math.abs(dx) > 50) showPhoto(at + (dx < 0 ? 1 : -1)) });
document.addEventListener('keydown', e => { if (D.open && D.querySelector('.photo') && /^Arrow(Left|Right)$/.test(e.key)) showPhoto(at + (e.key === 'ArrowRight' ? 1 : -1)) });

/* ---------- extras: dates, bringing, notes, questions, wine ---------- */
// Rebuilds a panel without losing anything half-typed in it.
function fill(el, html) {
  const was = {}, on = el.contains(document.activeElement) && document.activeElement.id;
  el.querySelectorAll('input[id],textarea[id],select[id]').forEach(i => was[i.id] = i.type === 'checkbox' ? i.checked : i.value);
  el.innerHTML = html;
  for (const k in was) { const i = $(k); if (i && el.contains(i)) i.type === 'checkbox' ? i.checked = was[k] : was[k] && (i.value = was[k]) }
  if (on && $(on)) $(on).focus();
}
const clear = (...ids) => ids.forEach(i => { if ($(i)) $(i).value = '' });
const panel = (id, after) => { if (!$(id)) $(after).insertAdjacentHTML('afterend', `<div class="sheet" id="${id}"></div>`); return $(id) };
const mineOr = (row, k) => row[k] === me.id || me.is_admin;
const faces = ids => ids.length ? `<span class="faces">${ids.slice(0, 6).map(i => av(member(i))).join('')}</span>` : '';

function drawPlans(m) {
  if (!$('mhost')) $('mnote').closest('label').insertAdjacentHTML('beforebegin', '<label>Who’s hosting?<select id="mhost"></select></label>');
  if (!$('mform').contains(document.activeElement)) $('mhost').innerHTML = '<option value="">Not decided</option>' + crew().map(x => `<option value="${x.id}" ${m?.host_id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');

  const B = panel('bring', 'mform'), I = m ? items.filter(i => i.meetup_id === m.id) : [], need = I.filter(i => !inCrew(i.member_id)).length;
  B.hidden = !m;
  if (m) fill(B, `<h2>Who’s bringing what</h2><p class="soft" style="margin:4px 0 6px">${!I.length ? 'Nothing on the list yet. Add wine, snacks or anything else you need.' : need ? `${count(need, 'thing')} still needed.` : 'Everything’s covered.'}</p>
  ${I.map(i => { const w = who(i.member_id); return `<div class="invite"><div><b>${esc(i.item)}</b><br><small class="soft">${w ? (w === 'You' ? 'You’re bringing this' : esc(w) + ' is bringing this') : 'Still needed'}</small></div><div class="row">${me.takes_part && (!w || w === 'You') ? `<button class="btn alt" data-claim="${i.id}" data-yes="${w ? 0 : 1}">${w ? 'I can’t bring it' : 'I’ll bring it'}</button>` : ''}${mineOr(i, 'created_by') ? `<button class="link" data-rm="bring_items" data-id="${i.id}">Remove</button>` : ''}</div></div>` }).join('')}
  <form class="form" id="bform" style="margin-top:14px"><label>Add to the list<input id="bitem" required maxlength="80" autocomplete="off" placeholder="A bottle of red"></label>${me.takes_part ? '<label class="tick flat"><input type="checkbox" id="bme">I’ll bring it</label>' : ''}<button class="btn">Add to list</button></form>`);

  const P = panel('poll', 'bring'), V = d => votes.filter(v => v.date_id === d.id), top = Math.max(0, ...dates.map(d => V(d).length));
  fill(P, `<h2>Find a date</h2><p class="soft" style="margin:4px 0 6px">${dates.length ? canPlan() ? 'Tick every date you can make, then choose the best one.' : 'Tick every date you can make. An admin will choose the best one.' : 'Suggest a few dates and see which suits most people.'}</p>
  ${dates.map(d => { const v = V(d), on = v.some(x => x.member_id === me.id); return `<div class="invite"><div><b>${fmtDay(d.starts_at)}</b><br><small class="soft">${fmtTime(d.starts_at)}. ${v.length ? `${count(v.length, 'person', 'people')} can make it${v.length === top && dates.length > 1 ? ', the most so far' : ''}` : 'No votes yet'}</small>${faces(v.map(x => x.member_id))}</div><div class="row">${me.takes_part ? `<button class="btn ${on ? '' : 'alt'}" data-vote="${d.id}" aria-pressed="${on}">${on ? 'I can make it' : 'Can you make it?'}</button>` : ''}${canPlan() ? `<button class="link" data-usedate="${d.id}">Choose</button>` : ''}${mineOr(d, 'created_by') ? `<button class="link" data-rm="poll_dates" data-id="${d.id}">Remove</button>` : ''}</div></div>` }).join('')}
  <form class="form" id="dform" style="margin-top:14px"><div class="pair"><label>Date<input type="date" id="ddate" required min="${localDate(new Date())}"></label><label>Time<input type="time" id="dtime" required value="19:30"></label></div><button class="btn">Suggest this date</button></form>`);
}
function useDate(id) {
  const d = dates.find(x => x.id === id), m = meetups.filter(x => new Date(x.starts_at) > Date.now()).sort((a, b) => a.starts_at < b.starts_at ? -1 : 1)[0]; if (!d) return;
  show(`${CLOSE}<div><h2>Meet on ${fmtDay(d.starts_at)}?</h2><p class="soft">${fmtTime(d.starts_at)}</p></div><p>${m ? `This moves the meet-up planned for ${fmtDay(m.starts_at)}. ` : ''}Everyone who ticked this date will be marked as going, and the poll will close.</p><form class="form" id="uform" data-id="${id}"><label>Where<input id="uplace" required maxlength="200" value="${esc(m?.place)}"></label><button class="btn">Set the date</button></form>`);
}

// Where a note sits, in the reader's own edition when we know its page count.
const whereIs = (b, x) => { const f = myFormat(b), t = total(b, f); return f !== 'kindle' && t ? `Page ${Math.max(1, Math.round(x * t))}` : `${Math.round(x * 100)}% through` };
function notesPart(b) {
  const L = notes.filter(n => n.book_id === b.id).sort((a, c) => a.place - c.place || (a.created_at < c.created_at ? -1 : 1)), more = Math.max(0, +(waiting[b.id]?.notes || 0) - L.length), f = myFormat(b), t = f === 'kindle' ? 0 : total(b, f), p = prog(b);
  return `<div><h3>Notes along the way</h3><p class="soft" style="margin-top:4px">${!me.takes_part ? 'Notes open to you on the day the club meets.' : 'You only see notes up to where you’ve read, so there are no spoilers.'}</p>
  ${L.map(n => `<div class="rev">${av(member(n.member_id))}<span><b>${esc(who(n.member_id))}</b><br><small class="soft">${whereIs(b, n.place)}</small></span>${n.member_id === me.id ? `<button class="link" data-rm="notes" data-id="${n.id}">Delete</button>` : '<span></span>'}<p>${esc(n.body)}</p></div>`).join('')}
  ${more ? `<p class="hide" style="margin-top:12px"><b>${count(more, 'note')} further on.</b> ${me.takes_part && b.status === 'now' ? 'They’ll appear as you update your progress.' : 'They open on the day the club meets.'}</p>` : L.length ? '' : '<p class="hide" style="margin-top:12px">No notes yet.</p>'}</div>
  ${me.takes_part ? `<form class="form" id="nform"><label>Add a note<textarea id="nbody" rows="3" required maxlength="1000" placeholder="A theory, a favourite line, a question"></textarea></label><label>${t ? `Which page is it about? (of ${t})` : 'How far through is it? (%)'}<input type="number" inputmode="numeric" id="nplace" required min="${t ? 1 : 0}" max="${t || 100}" step="1" value="${p ? (t ? Math.max(1, pageOf(b, p)) : pct(b, p)) : ''}"></label><button class="btn">Add note</button></form>` : ''}`;
}
function questionsPart(b) {
  const L = questions.filter(q => q.book_id === b.id), more = Math.max(0, +(waiting[b.id]?.questions || 0) - L.length), open = revealed(b), mt = meetFor(b);
  return `<div><h3>Questions to discuss</h3><p class="soft" style="margin-top:4px">${open ? (rules.reviews_open === 'now' ? 'Add one whenever you think of it.' : 'Ready for the night.') : `Everyone’s questions open ${opensOn(mt)}.`}</p>
  ${L.map(q => { const w = who(q.member_id); return `<div class="rev ${w ? '' : 'plain'}">${w ? av(member(q.member_id)) : ''}<b>${esc(w || 'The club')}</b>${mineOr(q, 'member_id') ? `<button class="link" data-rm="questions" data-id="${q.id}">Delete</button>` : '<span></span>'}<p>${esc(q.body)}</p></div>` }).join('')}
  ${more ? `<p class="hide" style="margin-top:12px"><b>${count(more, L.length ? 'other question' : 'question')} waiting.</b></p>` : L.length ? '' : '<p class="hide" style="margin-top:12px">No questions yet. Add one while you think of it.</p>'}</div>
  <form class="form" id="qform"><label>Add a question<textarea id="qbody" rows="2" required maxlength="600" placeholder="Did anyone trust the narrator?"></textarea></label><button class="btn">Add question</button></form>`;
}

const KIND = { red: 'Red', white: 'White', rose: 'Rosé', fizz: 'Fizz', other: 'Something else' };
const wineAvg = w => { const s = sips.filter(x => x.wine_id === w.id).map(x => x.score); return s.length ? mean(s) : null };
function winePart(id) {
  const W = wines.filter(w => w.meetup_id === id);
  return `<div class="det"><h3>What we drank</h3>${W.map(w => { const a = wineAvg(w), n = sips.filter(x => x.wine_id === w.id).length, my = sips.find(x => x.wine_id === w.id && x.member_id === me.id)?.score; return `<div class="invite"><i class="glass ${w.kind}"></i><div><b>${esc(w.name)}</b><br><small class="soft">${KIND[w.kind]}${a == null ? ', no scores yet' : `, ${f1(a)} out of 10 from ${n}`}</small></div><div class="row">${me.takes_part ? `<select data-sip="${w.id}" aria-label="Your score for ${esc(w.name)}"><option value="">Score it</option>${[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(k => `<option value="${k}" ${k === my ? 'selected' : ''}>${k} out of 10</option>`).join('')}</select>` : ''}${mineOr(w, 'added_by') ? `<button class="link" data-rm="wines" data-id="${w.id}">Remove</button>` : ''}</div></div>` }).join('') || '<p class="soft">Nothing logged yet. Add a bottle and score it.</p>'}
  <form class="form" id="wform"><div class="pair"><label>What was it?<input id="wname" required maxlength="120" autocomplete="off" placeholder="Malbec, 2021"></label><label>Type<select id="wkind">${Object.keys(KIND).map(k => `<option value="${k}">${KIND[k]}</option>`).join('')}</select></label></div><button class="btn alt">Add a drink</button></form></div>`;
}

/* ---------- year in review ---------- */
const lenOf = b => b.paperback_pages || b.hardback_pages || 0;
function yearFacts(y) {
  const L = by('read').filter(b => b.finished_on?.startsWith(y)).sort(newest), S = L.filter(b => avg(b) != null).sort((a, b) => avg(b) - avg(a)), ids = new Set(S.map(b => b.id));
  const given = tally(reviews.filter(r => ids.has(r.book_id)), r => r.member_id).map(([id, r]) => [member(id)?.name || '', mean(r.map(x => x.score))]).sort((a, b) => a[1] - b[1]);
  const met = meetups.filter(m => new Date(m.starts_at) < Date.now() && londonDate(m.starts_at).startsWith(y)), mid = new Set(met.map(m => m.id)), sip = wines.filter(w => mid.has(w.meetup_id) && wineAvg(w) != null).sort((a, b) => wineAvg(b) - wineAvg(a))[0];
  return { y, books: L, pages: L.reduce((t, b) => t + lenOf(b), 0), met: met.length, score: S.length ? mean(S.map(avg)) : null, top: S[0], critic: given.length > 1 ? given[0] : null, sip };
}
let yearPic = null;
async function drawYear(F) {
  const c = document.createElement('canvas'), W = c.width = 1080, H = c.height = 1350, g = c.getContext('2d'), font = (w, s) => g.font = `${w} ${s}px -apple-system,BlinkMacSystemFont,Figtree,system-ui,sans-serif`;
  const fit = (t, max, w, s) => { do font(w, s); while (g.measureText(t).width > max && (s -= 2) > 20) };
  const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#c3dcea'); bg.addColorStop(1, '#edf5f9'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  try { const im = await createImageBitmap(await (await fetch('img/mark.png?v=5')).blob()); g.save(); g.beginPath(); g.roundRect(72, 72, 104, 104, 24); g.clip(); g.drawImage(im, 72, 72, 104, 104); g.restore() } catch {}
  g.fillStyle = '#0f2430'; g.textBaseline = 'middle'; font(600, 40); g.fillText('Read Sip Repeat', 204, 124); g.textBaseline = 'alphabetic'; font(700, 128); g.fillText(`Our ${F.y}`, 66, 318);
  const figs = [[F.books.length, F.books.length === 1 ? 'book' : 'books'], ...(F.pages ? [[F.pages.toLocaleString('en-GB'), 'pages']] : []), [F.met, F.met === 1 ? 'meet-up' : 'meet-ups'], ...(F.score != null ? [[f1(F.score), 'average']] : [])], fw = (W - 144 - 18 * (figs.length - 1)) / figs.length;
  figs.forEach(([n, l], i) => { const x = 72 + i * (fw + 18); g.fillStyle = '#fff'; g.beginPath(); g.roundRect(x, 374, fw, 168, 34); g.fill(); g.fillStyle = '#0f2430'; fit(String(n), fw - 44, 700, 66); g.fillText(n, x + 26, 462); g.fillStyle = '#5b717d'; font(500, 32); g.fillText(l, x + 26, 510) });
  // The year's books, standing on a shelf.
  const B = [...F.books].reverse().slice(0, 16), gap = 8, sw = Math.min(92, (W - 144 - gap * (B.length - 1)) / Math.max(1, B.length)), base = 890; let x = (W - (sw * B.length + gap * (B.length - 1))) / 2;
  B.forEach(b => { const l = look(b), h = 230 + (l.h - 168) * 2.2; g.fillStyle = l.p[0]; g.beginPath(); g.roundRect(x, base - h, sw, h, [12, 12, 4, 4]); g.fill(); g.strokeStyle = '#0f243018'; g.lineWidth = 2; g.stroke(); g.save(); g.translate(x + sw / 2, base - h + 22); g.rotate(Math.PI / 2); g.fillStyle = l.p[1]; g.textBaseline = 'middle'; const max = h - 44, wd = b.title.split(' '); let lines = [b.title], fs = Math.min(30, sw * .42);
    const wide = () => Math.max(...lines.map(t => g.measureText(t).width)); font(700, fs);
    if (wide() * .8 > max && wd.length > 1) { let k = 1; while (k < wd.length - 1 && wd.slice(0, k).join(' ').length < b.title.length / 2) k++; lines = [wd.slice(0, k).join(' '), wd.slice(k).join(' ')]; fs = Math.min(26, sw * .32); font(700, fs) }
    while (wide() > max && fs > 11) font(700, --fs);
    lines.forEach((t, k) => g.fillText(t, 0, (k - (lines.length - 1) / 2) * fs * 1.12)); g.restore(); x += sw + gap });
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(56, base, W - 112, 16, 8); g.fill(); g.fillStyle = '#1b475f22'; g.fillRect(72, base + 16, W - 144, 10);
  const rows = [F.top && ['Favourite book', F.top.title, f1(avg(F.top))], F.critic && ['Toughest critic', F.critic[0], f1(F.critic[1])], F.sip && ['Best sip', F.sip.name, f1(wineAvg(F.sip))]].filter(Boolean);
  rows.forEach(([l, t, n], i) => { const y = 962 + i * 116; g.fillStyle = '#5b717d'; g.textBaseline = 'alphabetic'; font(500, 30); g.fillText(l, 72, y + 22); g.fillStyle = '#0f2430'; fit(t, 780, 700, 46); g.fillText(t, 72, y + 74); g.fillStyle = '#22658a'; g.textAlign = 'right'; font(700, 62); g.fillText(n, W - 72, y + 66); g.textAlign = 'left' });
  return new Promise(r => c.toBlob(r, 'image/png'));
}
async function showYear(y) {
  const F = yearFacts(y); yearPic = null;
  show(`${CLOSE}<h2>Our ${y} in review</h2><div id="ypic" class="photo"></div><div class="row"><button class="btn" data-shareyear="${y}" disabled id="yshare">Share picture</button></div><p class="soft"><small>Anyone you send the picture to can see what’s on it.</small></p>`);
  const pic = await drawYear(F); if (!$('ypic') || !pic) return; yearPic = pic;
  const im = new Image(); im.alt = `Our ${y}: ${count(F.books.length, 'book')}, ${count(F.met, 'meet-up')}${F.top ? `, favourite ${F.top.title}` : ''}`; im.src = URL.createObjectURL(pic); $('ypic').replaceChildren(im); $('yshare').disabled = false;
}
async function shareYear(y) {
  const name = `read-sip-repeat-${y}.png`, f = new File([yearPic], name, { type: 'image/png' });
  if (window.saveFile) return window.saveFile(name, yearPic);
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [f] })) { try { return await navigator.share({ files: [f] }) } catch (e) { if (e.name === 'AbortError') return } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(yearPic); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
}

/* ---------- random picker ---------- */
function spin() {
  if (busy) return; const O = odds().filter(o => o.p > 0); if (!O.length) return;
  let x = crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32, w = O.at(-1).b; for (const o of O) if ((x -= o.p) < 0) { w = o.b; break }
  const el = [...$('recase').querySelectorAll('.spine')], wi = O.findIndex(o => o.b === w), still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const N = still ? 1 : el.length * Math.max(1, Math.round(20 / el.length)) + wi + 1; let k = still ? wi : 0, left = N; busy = true; $('spin').disabled = true;
  const step = () => {
    el.forEach((e, i) => e.classList.toggle('hit', i === k % el.length));
    if (--left <= 0) return setTimeout(() => {
      busy = false; $('spin').disabled = false; el.forEach(e => e.classList.remove('hit'));
      show(`<div class="in win">${CLOSE}<p class="soft">Our next read is</p>${cover(w)}<h2>${esc(w.title)}</h2><p>${esc(w.author)}</p><p class="soft">${pickedBy(w)}</p><div class="row" style="justify-content:center"><button class="btn" data-choose="${w.id}">Make this our next read</button><button class="btn alt" data-again>Pick again</button></div></div>`);
    }, still ? 0 : 650);
    k++; setTimeout(step, 60 + 240 * (1 - left / N) ** 3);
  }; step();
}

/* ---------- calendar and sharing ---------- */
function ics(m) {
  const g = d => new Date(d).toISOString().replace(/[-:]|\.\d+/g, ''), q = x => String(x).replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n'), b = book(m.book_id);
  const data = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Read Sip Repeat//EN', 'BEGIN:VEVENT', `UID:${m.id}@${location.hostname}`, 'DTSTAMP:' + g(Date.now()), 'DTSTART:' + g(m.starts_at), 'DTEND:' + g(+new Date(m.starts_at) + 2 * 36e5), 'SUMMARY:' + q('Read Sip Repeat' + (b ? ': ' + b.title : '')), 'LOCATION:' + q(m.place), 'DESCRIPTION:' + q(m.note), 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  if (window.saveFile) return window.saveFile('read-sip-repeat.ics', data);
  const a = document.createElement('a'), u = URL.createObjectURL(new Blob([data], { type: 'text/calendar' })); a.href = u; a.download = 'read-sip-repeat.ics'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 6e4);
}
function mailInvite(i) {
  show(`${CLOSE}<div><h2>Email ${esc(i.label)}’s invite</h2><p class="soft">They’ll get a link that’s just for them.</p></div><form class="form" id="eform" data-token="${esc(i.token)}"><label>Their email<input type="email" id="emto" required maxlength="254" autocomplete="off" value="${esc(i.emailed_to)}"></label><button class="btn">Send invite</button></form>`);
}
const sendInvite = async (token, to) => { ok(await db.rpc('email_invite', { p_token: token, p_email: to })); await refresh(); toast(`Invite emailed to ${to}`) };
async function copyInvite(i) {
  try { await navigator.clipboard.writeText(inviteUrl(i)); toast(`Link copied for ${i.label}`) }
  catch { show(`${CLOSE}<h2>Copy this link</h2><label>Invite link for ${esc(i.label)}<input readonly value="${esc(inviteUrl(i))}"></label>`); D.querySelector('input').select() }
}
/* ---------- profile pictures ---------- */
const picEdit = m => `<div class="pic" id="pic">${av(m)}<div class="row"><label class="btn alt pickfile">${m.avatar ? 'Change picture' : 'Add a picture'}<input type="file" accept="image/*" data-avatar="${m.id}" aria-label="Choose a profile picture"></label>${m.avatar ? `<button type="button" class="link" data-nopic="${m.id}">Remove</button>` : ''}</div></div>`;
async function setPicture(id, file) {
  const old = member(id).avatar, st = db.storage.from('photos'), path = file ? `${me.id}/${crypto.randomUUID()}` : null;
  if (file) ok(await st.upload(path + '.jpg', await shrink(file, 400, 400, true), { contentType: 'image/jpeg', cacheControl: '3600' }));
  ok(await db.rpc('set_avatar', { p_member: id, p_path: path }));
  if (old) await st.remove([old + '.jpg']).catch(() => {});
  await refresh(); if ($('pic')) { $('pic').outerHTML = picEdit(member(id)); fillPhotos(D, '.av img') } toast(file ? 'Picture saved' : 'Picture removed');
}

/* ---------- admins ---------- */
async function takePart(yes) { ok(await db.rpc('set_taking_part', { p_taking_part: yes })); await refresh(); toast(yes ? 'You’re taking part in the club' : 'You’re hidden from the club, and still an admin') }
function manage(id) {
  const m = member(id); if (!m) return D.close();
  show(`${CLOSE}<div><h2>${esc(m.name)}</h2><p class="soft">${m.is_owner ? 'Admin, and set up the club' : m.is_admin ? 'Admin' : 'Member'}${m.takes_part ? '' : ', not taking part'}</p></div>${picEdit(m)}${m.is_owner ? '<p class="soft">The person who set up the club always stays an admin.</p>' : `<p class="soft">Admins can invite and remove people, choose other admins, and remove any book, meet-up or photo.</p><div class="row"><button class="btn" data-admin="${m.is_admin ? 0 : 1}" data-id="${m.id}">${m.is_admin ? 'Remove as admin' : 'Make an admin'}</button><button class="btn alt" data-kick="${m.id}">Remove from club</button></div>`}`);
}

/* ---------- account ---------- */
const COLOURS = ['#8a1f3c', '#7a4b8c', '#2d6a9f', '#a35a1c', '#3e7354', '#b0455f', '#4a5a9c', '#7d6a1f'];
function account() {
  show(`${CLOSE}<h2>Your account</h2>${picEdit(me)}<form class="form" id="nf">${field('nn', 'Your name', me.name, 'required maxlength="40"')}<div><b>Your colour</b><div class="sw" style="margin-top:8px">${COLOURS.map(c => `<button type="button" data-colour="${c}" aria-label="Colour ${c}" aria-pressed="${c === me.colour}" style="background:${c}"></button>`).join('')}</div></div><button class="btn">Save changes</button></form>${extras && me.takes_part ? `<div class="det"><label class="tick flat"><input type="checkbox" id="mails" ${me.email_reminders ? 'checked' : ''}>Email me about meet-ups</label><p class="soft"><small>When a date is set, changed or cancelled, a week before, and the day before.</small></p></div>` : ''}${me.is_admin ? `<div class="det"><label class="tick" style="box-shadow:none;background:var(--tint)"><input type="checkbox" id="part" ${me.takes_part ? 'checked' : ''}>I’m taking part in the club</label><p class="soft"><small>When this is off you still manage everything, but you don’t appear in the members list, scores or stats.</small></p></div>` : ''}
  <form class="form det" id="ce"><h3>Your email</h3><div id="myemail"></div><label>New email address<input type="email" id="newmail" required autocomplete="email"></label><button class="btn alt">Change email</button></form>
  <form class="form det" id="cp"><h3>Change your password</h3><label>New password<input type="password" id="np" required minlength="10" autocomplete="new-password"></label><button class="btn alt">Change password</button></form><button class="btn alt" id="out">Sign out</button>`);
  showEmail();
  // Another device may have confirmed a change since, so check for the latest.
  db.auth.getUser().then(r => { if (r.data?.user) { user = r.data.user; showEmail() } }).catch(() => {});
}
const showEmail = () => { if ($('myemail')) $('myemail').innerHTML = `<p style="overflow-wrap:anywhere"><b>${esc(user.email)}</b></p><p class="soft"><small>You sign in with this, and club emails go here. Other members can’t see it.</small></p>${user.new_email ? `<p class="hide" style="margin-top:10px;overflow-wrap:anywhere">Waiting for you to confirm <b>${esc(user.new_email)}</b>. Open the link we emailed you. If you get one at your old address too, open both.</p>` : ''}` };

/* ---------- signing in ---------- */
const token = () => store.get('rsr-invite');
{ const u = new URL(location.href), t = u.searchParams.get('invite'); if (t) { store.set('rsr-invite', t); u.searchParams.delete('invite'); history.replaceState(null, '', u.pathname + u.search + u.hash) } }
function gate(mode, msg = '') {
  $('wait').hidden = $('app').hidden = true; if (D.open) D.close(); const g = $('gate'); g.hidden = false; g.dataset.mode = mode;
  const email = '<label>Email<input type="email" id="ge" required autocomplete="email"></label>', pw = n => `<label>Password<input type="password" id="gp" required ${n ? 'minlength="10" autocomplete="new-password"' : 'autocomplete="current-password"'}></label>`, nm = v => `<label>Your name<input id="gn" required maxlength="40" autocomplete="given-name" value="${esc(v)}"></label>`;
  const V = {
    signin: ['Welcome back', email + pw(0), 'Sign in', [['link', 'Email me a sign-in link'], ['forgot', 'Forgot your password?'], ['signup', 'I have an invite']]],
    signup: ['Join the club', nm('') + email + pw(1) + '<small class="soft">Use at least 10 characters.</small>', 'Create account', [['signin', 'I already have an account']]],
    link: ['Sign in by email', email, 'Email me a sign-in link', [['signin', 'Use my password instead']]],
    forgot: ['Reset your password', email, 'Email me a reset link', [['signin', 'Back to sign in']]],
    newpass: ['Choose a new password', pw(1), 'Save password', []],
    join: ['One last step', nm(user?.user_metadata?.name || '') + `<label>Invite link<input id="gi" autocomplete="off" value="${esc(token() ? HOME + '?invite=' + token() : '')}" placeholder="Paste the link you were sent"></label>`, 'Join the club', [['out', 'Sign out']]],
    setup: ['Nearly there', '<p>This app isn’t connected to its database yet. Add your Supabase address and publishable key to <b>docs/js/config.js</b>.</p>', '', []]
  }[mode];
  g.innerHTML = `<img src="img/logo.jpg?v=5" alt="Read Sip Repeat"><h1>${V[0]}</h1><form class="sheet form" id="gf"><div class="msg" id="gm" role="status">${esc(msg)}</div>${V[1]}${V[2] ? `<button class="btn">${V[2]}</button>` : ''}</form><div class="links">${V[3].map(([m, t]) => `<button class="link" data-gate="${m}">${t}</button>`).join('')}</div>`;
}
async function submitGate() {
  const mode = $('gate').dataset.mode, v = i => $(i)?.value.trim(), say = m => $('gm').textContent = m;
  try {
    if (mode === 'signin') ok(await db.auth.signInWithPassword({ email: v('ge'), password: $('gp').value }));
    if (mode === 'signup') { const d = ok(await db.auth.signUp({ email: v('ge'), password: $('gp').value, options: { data: { name: v('gn') }, emailRedirectTo: HOME } })); if (!d.session) gate('signin', 'Check your email and open the link we sent, then sign in.') }
    if (mode === 'link') { ok(await db.auth.signInWithOtp({ email: v('ge'), options: { shouldCreateUser: false, emailRedirectTo: HOME } })); say('Check your email for a sign-in link.') }
    if (mode === 'forgot') { ok(await db.auth.resetPasswordForEmail(v('ge'), { redirectTo: HOME })); say('If there’s an account for that email, a reset link is on its way.') }
    if (mode === 'newpass') { ok(await db.auth.updateUser({ password: $('gp').value })); await enter(); toast('Password saved') }
    if (mode === 'join') { const m = (v('gi') || '').match(/(?:invite=)?([0-9a-f]{32})\b/); store.set('rsr-invite', m ? m[1] : null); await join(v('gn')) }
  } catch (e) { if ($('gm')) say(friendly(e)) }
}
async function join(name) { ok(await db.rpc('join_club', { p_name: name, p_token: token() })); store.set('rsr-invite', null); await load(); if (!me) throw new Error('Something went wrong joining the club. Try again.'); draw(); if (me.is_admin) askTakingPart() }
const askTakingPart = () => show(`${CLOSE}<h2>You’re an admin</h2><p>Will you be reading along with the club?</p><p class="soft">If not, you can still manage everything, but you won’t appear in the members list, scores or stats. You can change this in your account.</p><div class="row"><button class="btn" data-part="1">Yes, I’m taking part</button><button class="btn alt" data-part="0">No, I just run it</button></div>`);
let entering;
const enter = () => entering ||= (async () => {
  try {
    const s = ok(await db.auth.getSession()).session; user = s?.user || null;
    if (!user) return gate(token() ? 'signup' : 'signin');
    await load(); if (me) return draw();
    const name = user.user_metadata?.name;
    if (name) try { return await join(name) } catch (e) { return gate('join', token() ? friendly(e) : 'You need an invite link to join this club.') }
    gate('join');
  } catch (e) { gate(user ? 'join' : 'signin', friendly(e)) }
})().finally(() => entering = null);

/* ---------- light and dark ---------- */
const root = document.documentElement, darkMq = matchMedia('(prefers-color-scheme:dark)'), isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : darkMq.matches;
const paintMode = () => { const d = isDark(); $('mode').innerHTML = d ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.500"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.400 1.400M17.600 17.600 19 19M19 5l-1.400 1.400M6.400 17.600 5 19"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z"/></svg>'; $('mode').setAttribute('aria-label', d ? 'Switch to light mode' : 'Switch to dark mode'); // A fresh tag, as some browsers miss a change to the old one.
  const old = document.querySelector('meta[name=theme-color]'), tag = old.cloneNode(); tag.content = d ? '#13242e' : '#d3e6f0'; old.replaceWith(tag) };
// Safari only colours the bars around the page as it loads, so there the page reloads and comes back to the same spot.
const safari = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Safari/.test(navigator.userAgent) && !/Chrom|Android|Edg/.test(navigator.userAgent));
let typed = false, back = null;
try { back = JSON.parse(sessionStorage.getItem('rsr-back')); sessionStorage.removeItem('rsr-back'); if (back) tab = back.tab } catch {}
document.addEventListener('input', e => { if (e.target.closest('form')) typed = true }); document.addEventListener('submit', () => typed = false);
function switchMode() {
  const m = isDark() ? 'light' : 'dark'; root.dataset.theme = m; store.set('rsr-theme', m); paintMode();
  if (safari && !typed && store.get('rsr-theme') === m) try { sessionStorage.setItem('rsr-back', JSON.stringify({ tab, y: scrollY })); location.reload() } catch {}
}
{ const t = store.get('rsr-theme'); if (t === 'dark' || t === 'light') root.dataset.theme = t } paintMode(); darkMq.addEventListener('change', paintMode);

/* ---------- clicks ---------- */
// Anything that can't be undone needs a second tap on the same button.
const sure = (t, label) => { if (t.dataset.sure) return true; t.dataset.sure = 1; t.textContent = label; return false };
document.addEventListener('click', e => {
  if (e.target === D) return D.close();
  const t = e.target.closest('button'); if (!t) return; const d = t.dataset;
  if (t.id === 'gear') { tab = 'settings'; draw(); scrollTo(0, 0) }
  else if (t.id === 'mode') switchMode();
  else if (d.gate === 'out' || t.id === 'out') run(t, async () => { ok(await db.auth.signOut({ scope: 'local' })); user = me = null; tab = 'shelf'; gate('signin') })
  else if (d.gate) gate(d.gate);
  else if (d.tab) { tab = d.tab; draw(); scrollTo(0, 0) }
  else if (d.book) { if (!busy) showBook(d.book) }
  else if (d.add) { addTo = d.add; bookForm({}) }
  else if ('x' in d) D.close();
  else if (d.edit) { openBook = d.edit; bookForm(book(d.edit)) }
  else if (d.back) showBook(d.back);
  else if (t.id === 'spin') spin();
  else if ('again' in d) { D.close(); spin() }
  else if (d.choose) run(t, async () => { ok(await db.rpc('choose_book', { p_book: d.choose })); tab = 'shelf'; await refresh(); D.close(); scrollTo(0, 0); toast(`${current().title} is our next read`) });
  else if (d.status) run(t, async () => { ok(await db.from('books').update({ status: d.status }).eq('id', d.id)); await refresh(); D.close(); toast(d.status === 'read' ? 'Moved to finished books' : 'Put back with the recommendations') });
  else if (d.del) { if (sure(t, 'Remove book and its reviews?')) run(t, async () => { ok(await db.from('books').delete().eq('id', d.del)); await refresh(); D.close(); toast('Book removed') }) }
  else if (d.s) { rate = +d.s; D.querySelectorAll('[data-s]').forEach(b => { const on = +b.dataset.s === rate; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on) }) }
  else if (d.ed) run(t, async () => { const b = book(openBook), q = frac(b, prog(b)), n = total(b, d.ed); await saveProgress(b, d.ed, n ? Math.round(q * n) : null, q); if (document.activeElement === document.body) D.querySelector(`[data-ed="${d.ed}"]`)?.focus() });
  else if (d.done) run(t, async () => { const b = book(d.done), f = myFormat(b); await saveProgress(b, f, total(b, f), 1); await refresh(); showBook(b.id, 'reviews'); toast('Finished. Add your score and review.') });
  else if (d.rsvp) run(t, async () => { const row = { meetup_id: d.meet, member_id: me.id, reply: d.rsvp }; ok(await db.from('rsvps').upsert(row)); rsvps = rsvps.filter(r => !(r.meetup_id === d.meet && r.member_id === me.id)).concat(row); draw() });
  else if (d.ics) ics(meetups.find(m => m.id === d.ics));
  else if (t.id === 'mcancel') { if (sure(t, 'Really cancel it?')) run(t, async () => { ok(await db.from('meetups').delete().eq('id', $('mform').dataset.id)); t.blur(); await refresh(); toast('Meet-up cancelled') }) }
  else if (d.mailinvite) mailInvite(invites.find(i => i.token === d.mailinvite));
  else if (d.copy) copyInvite(invites.find(i => i.token === d.copy));
  else if (d.uninvite) { if (t.textContent === 'Remove' || sure(t, 'Cancel this invite?')) run(t, async () => { ok(await db.from('invites').delete().eq('token', d.uninvite)); await refresh(); toast('Invite cancelled. That link no longer works.') }) }
  else if (d.part2) { part = d.part2; showBook(openBook, part); D.querySelector(`[data-part2="${part}"]`)?.focus({ preventScroll: true }) }
  else if (d.vote) run(t, async () => { const on = t.getAttribute('aria-pressed') === 'true', q = db.from('poll_votes'); ok(on ? await q.delete().eq('date_id', d.vote).eq('member_id', me.id) : await q.insert({ date_id: d.vote })); await refresh() });
  else if (d.usedate) useDate(d.usedate);
  else if (d.claim) run(t, async () => { ok(await db.rpc('claim_item', { p_item: d.claim, p_mine: d.yes === '1' })); await refresh() });
  else if (d.haveread) run(t, async () => { const on = t.getAttribute('aria-pressed') === 'true', q = db.from('already_read'); ok(on ? await q.delete().eq('book_id', d.haveread).eq('member_id', me.id) : await q.insert({ book_id: d.haveread })); await refresh(); showBook(d.haveread) });
  else if (d.rm) { if (sure(t, 'Sure?')) run(t, async () => { ok(await db.from(d.rm).delete().eq('id', d.id)); await refresh(); if (d.rm === 'wines') showAlbum(album); else if (D.open) showBook(openBook) }) }
  else if (d.year) showYear(d.year);
  else if (d.shareyear) run(t, () => shareYear(d.shareyear));
  else if (d.nopic) run(t, () => setPicture(d.nopic, null));
  else if (d.part) run(t, async () => { await takePart(d.part === '1'); D.close() });
  else if (d.manage) manage(d.manage);
  else if (d.admin) run(t, async () => { ok(await db.rpc('set_admin', { p_member: d.id, p_admin: d.admin === '1' })); await refresh(); if (me.is_admin) manage(d.id); else D.close(); toast(d.admin === '1' ? 'They’re now an admin' : 'They’re no longer an admin') });
  else if (d.kick) { if (sure(t, 'Remove them and their reviews?')) run(t, async () => { ok(await db.from('members').delete().eq('id', d.kick)); await refresh(); D.close(); toast('Member removed') }) }
  else if (d.album) showAlbum(d.album);
  else if (d.open) showPhoto(+d.open);
  else if (d.unphoto) { if (sure(t, 'Delete this photo for everyone?')) run(t, async () => { const p = photos.find(x => x.id === d.unphoto); ok(await db.storage.from('photos').remove([p.path + '.jpg', p.path + '_t.jpg'])); ok(await db.from('photos').delete().eq('id', p.id)); await refresh(); showAlbum(album); toast('Photo deleted') }) }
  else if (t.id === 'me') account();
  else if (d.colour) t.parentNode.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b === t));
  else if (t.id === 'lookup') lookup();
  else if (d.hit) useHit(hits[+d.hit]);
});
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.id, t = e.submitter || e.target.querySelector('.btn');
  run(t, async () => {
    if (f === 'gf') await submitGate();
    if (f === 'af') { const row = await formRow(); row.status = addTo; if (addTo === 'rec') row.why = txt('aw'); ok(await db.from('books').insert(row)); tab = addTo === 'rec' ? 'next' : 'shelf'; await refresh(); D.close(); toast(row.title + ' added') }
    if (f === 'ef') { const id = openBook; ok(await db.from('books').update(await formRow()).eq('id', id)); await refresh(); showBook(id); toast('Details saved') }
    if (f === 'rf') { if (!rate) return toast('Choose a score from 1 to 10 first'); const id = openBook; ok(await db.from('reviews').upsert({ book_id: id, member_id: me.id, score: rate, body: $('rt').value.trim() })); await refresh(); showBook(id); toast('Review posted') }
    if (f === 'pf') { const b = book(openBook), fm = myFormat(b), n = num('pn') || 0; await saveProgress(b, fm, n, n / total(b, fm)); if (extras) load().catch(() => {}); toast(`Saved. You’re ${pct(b, prog(b))}% through.`) }
    if (f === 'tf') { const id = openBook, b = book(id), fm = myFormat(b); ok(await db.from('books').update({ [fm + '_pages']: num('tn') }).eq('id', id)); await refresh(); showBook(id); toast('Page count saved') }
    if (f === 'mform') {
      const row = { starts_at: new Date($('mdate').value + 'T' + $('mtime').value).toISOString(), place: $('mplace').value.trim(), note: $('mnote').value.trim(), ...(extras && $('mhost') ? { host_id: $('mhost').value || null } : {}) }, id = e.target.dataset.id;
      if (id) ok(await db.from('meetups').update(row).eq('id', id)); else ok(await db.from('meetups').insert({ ...row, book_id: current()?.id || null }));
      document.activeElement.blur(); await refresh(); toast('Meet-up saved');
    }
    if (f === 'bform') { ok(await db.from('bring_items').insert({ meetup_id: nextMeet().id, item: $('bitem').value.trim(), member_id: $('bme')?.checked ? me.id : null })); clear('bitem'); if ($('bme')) $('bme').checked = false; await refresh() }
    if (f === 'dform') { const w = new Date($('ddate').value + 'T' + $('dtime').value); if (w < Date.now()) return toast('Choose a date in the future'); ok(await db.from('poll_dates').insert({ starts_at: w.toISOString() })); clear('ddate'); await refresh() }
    if (f === 'uform') { ok(await db.rpc('choose_date', { p_date: e.target.dataset.id, p_place: $('uplace').value.trim() })); await refresh(); D.close(); scrollTo(0, 0); toast('Date set. Everyone who ticked it is going.') }
    if (f === 'nform') { const b = book(openBook), fm = myFormat(b), k = fm === 'kindle' ? 0 : total(b, fm); ok(await db.from('notes').insert({ book_id: b.id, place: Math.min(1, num('nplace') / (k || 100)), body: $('nbody').value.trim() })); await refresh(); showBook(b.id); toast('Note added') }
    if (f === 'qform') { ok(await db.from('questions').insert({ book_id: openBook, body: $('qbody').value.trim() })); await refresh(); showBook(openBook); toast('Question added') }
    if (f === 'wform') { ok(await db.from('wines').insert({ meetup_id: album, name: $('wname').value.trim(), kind: $('wkind').value })); await refresh(); showAlbum(album); toast('Added. Now score it.') }
    if (f === 'iform') { const i = ok(await db.from('invites').insert({ label: $('ilabel').value.trim(), as_admin: $('iadmin').checked }).select().single()); const to = $('imail')?.value.trim(); clear('ilabel', 'imail'); $('iadmin').checked = false; await refresh(); if (to) return await sendInvite(i.token, to); try { await navigator.clipboard.writeText(inviteUrl(i)); toast(`Invite created and link copied for ${i.label}`) } catch { toast(`Invite created. Press Copy link next to ${i.label}.`) } }
    if (f === 'eform') { await sendInvite(e.target.dataset.token, $('emto').value.trim()); D.close() }
    if (f === 'nf') { const c = D.querySelector('[data-colour][aria-pressed=true]')?.dataset.colour || me.colour; ok(await db.from('members').update({ name: $('nn').value.trim(), colour: c }).eq('id', me.id)); await refresh(); D.close(); toast('Changes saved') }
    if (f === 'ce') {
      const to = $('newmail').value.trim(); if (to.toLowerCase() === user.email.toLowerCase()) return toast('That’s already your email address');
      user = ok(await db.auth.updateUser({ email: to }, { emailRedirectTo: HOME })).user || user; $('newmail').value = ''; showEmail();
      toast(user.new_email ? 'Check your email to confirm the change' : 'Email address changed');
    }
    if (f === 'cp') { ok(await db.auth.updateUser({ password: $('np').value })); $('np').value = ''; toast('Password changed') }
  });
});
document.addEventListener('input', e => {
  const i = e.target.id;
  if (i === 'find' || i === 'sort' || i === 'view') { if (i === 'view') store.set('rsr-view', e.target.value); drawCase() }
  if (e.target.dataset.rule) run(null, async () => { const el = e.target, k = el.dataset.rule, was = rules[k], v = el.type === 'checkbox' ? el.checked : k === 'invite_days' ? +el.value : el.value; try { ok(await db.from('settings').update({ [k]: v }).eq('id', true)); await refresh(); toast('Saved for the whole club') } catch (x) { el.type === 'checkbox' ? el.checked = was : el.value = was; throw x } });
  if (i === 'syear') drawStats();
  if (i === 'at' || i === 'aa') { preview(); if (e.target.form.id === 'af' && !picUrl) { clearTimeout(findT); findT = setTimeout(() => $('hits') && lookup(), 900) } }
  if (e.target.dataset.avatar && e.target.files[0]) run(e.target.parentNode, () => setPicture(e.target.dataset.avatar, e.target.files[0]));
  if (e.target.dataset.sip && e.target.value) run(null, async () => { ok(await db.from('wine_scores').upsert({ wine_id: e.target.dataset.sip, member_id: me.id, score: +e.target.value })); await refresh(); showAlbum(album) });
  if (i === 'mails') run(null, async () => { const v = e.target.checked; try { ok(await db.from('members').update({ email_reminders: v }).eq('id', me.id)); me.email_reminders = v; toast(v ? 'Emails are on' : 'Emails are off') } catch (x) { e.target.checked = !v; throw x } });
  if (i === 'part') run(null, async () => { try { await takePart(e.target.checked) } catch (x) { e.target.checked = me.takes_part; throw x } });
  if (i === 'pi' && e.target.files.length) run(null, () => addPhotos(e.target.files));
  if (i === 'ai' && e.target.files[0]) run(null, async () => { pic = await shrink(e.target.files[0]); picUrl = URL.createObjectURL(pic); preview() });
});

/* ---------- start ---------- */
if (store.get('rsr-view') === 'all') $('view').value = 'all';
if (!ready) gate('setup');
else {
  let recovering = false;
  db.auth.onAuthStateChange((ev, s) => setTimeout(() => {
    if (ev === 'PASSWORD_RECOVERY') { recovering = true; user = s.user; gate('newpass') }
    else if (ev === 'INITIAL_SESSION') { if (!recovering) { const q = new URLSearchParams(location.hash.slice(1)), er = q.get('error_description'), note = q.get('message');
      if (er || note) history.replaceState(null, '', location.pathname);
      const say = er ? 'That link has expired or was already used. Ask for a new one.' : note ? 'Thanks, that’s one confirmed. Now open the link sent to your other email address.' : '';
      say && !s ? gate('signin', say) : enter().then(() => say && toast(say)) } }
    else if (ev === 'SIGNED_IN') { if (!me && !recovering) enter() }
    else if (ev === 'SIGNED_OUT' && me) { user = me = null; gate('signin') }
    else if (ev === 'USER_UPDATED') recovering = false;
  }));
  let seen = Date.now();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && me && !D.open && !busy && Date.now() - seen > 15e3) { seen = Date.now(); refresh().catch(() => {}) } });
}
}
