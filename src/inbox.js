// Notification centre: the bell in the top bar. Collects what deserves attention right now from data
// the app already has (no extra server calls): reactions on your own squad posts, squad mates who trained
// today, quests and rewards waiting to be collected, a streak that needs you tonight and a workout that is
// still running. Things you have looked at are remembered on this device, so the badge only counts news.
import {when} from './squad-ui.js';

const SEEN = 'arc-inbox-seen', MAX_SEEN = 400, WEEK = 7 * 864e5;
const readSeen = () => { try { const v = JSON.parse(localStorage.getItem(SEEN) || '[]'); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); } };
const writeSeen = set => { try { localStorage.setItem(SEEN, JSON.stringify([...set].slice(-MAX_SEEN))); } catch {} };

// What kind of post it was, in the words of the reaction notification (same rules as supabase/037).
export function postNoun(post) {
  const body = post?.body || '';
  if (post?.workout?.kind === 'cardio' || /^Löpning klart/.test(body)) return 'din löptur';
  if (post?.workout || /^.+ klart · \d+ set · /.test(body) || /^Styrkepass klart/.test(body)) return 'ditt pass';
  if (/^(Klar|På väg) · /.test(body)) return 'din vana';
  return 'ditt inlägg';
}

// Names as "Maya", "Maya och Noah" or "Maya, Noah och 2 till". Returned as parts so that the names
// stay out of the text that gets translated.
export function nameList(names) {
  if (names.length <= 1) return {names: names.join(''), more: 0, and: ''};
  if (names.length === 2) return {names: names[0], more: 0, and: names[1]};
  return {names: names.slice(0, 2).join(', '), more: names.length - 2, and: ''};
}

// All items, newest first. Each: {key, kind, icon, tone, title, text, names, emoji, time, action, sticky}.
// `sticky` items (something to do) count in the badge until they are done; the rest count until seen.
// `quiet` items (your own running workout) are shown on top but never counted.
export function inboxItems({posts = [], members = [], selfId, quests = [], rewardReady = false, streak = null, habitStreak = 0, perfectToday = true, hour = 12, active = null, now = Date.now()}) {
  const items = [], nameOf = id => members.find(m => m.user_id === id)?.display_name || posts.find(p => p.user_id === id)?.name || posts.find(p => p.user_id === id)?.profiles?.display_name || 'Någon';
  if (active) items.push({key: 'active', kind: 'active', icon: 'clock', tone: 'mint', title: active.paused ? 'Ditt pass är pausat' : 'Ditt pass pågår', text: `${Math.floor(active.minutes)} min · tryck för att fortsätta`, time: '', action: 'nav:training', quiet: true});
  if (streak?.tone === 'risk') items.push({key: 'streak-training', kind: 'risk', icon: 'flame', tone: 'gold', title: 'Din träningsflamma slocknar ikväll', text: `${streak.days} träningsdagar i rad. Ett pass idag håller den vid liv.`, time: '', action: 'nav:training', sticky: true});
  if (habitStreak > 0 && !perfectToday && hour >= 17) items.push({key: 'streak-habits', kind: 'risk', icon: 'flame', tone: 'gold', title: 'Håll din streak vid liv', text: `${habitStreak} dagar i rad. Bocka av dagens vanor innan midnatt.`, time: '', action: 'nav:today', sticky: true});
  if (rewardReady) items.push({key: 'reward', kind: 'reward', icon: 'gift', tone: 'gold', title: 'Belöning att hämta', text: 'Du har gått upp i level. Öppna din belöning.', time: '', action: 'nav:journey:rewards', sticky: true});
  for (const q of quests) items.push({key: 'quest:' + q.id, kind: 'quest', icon: 'trophy', tone: 'gold', title: q.name, text: 'Uppdraget är klart. Öppna expeditionen och hämta det.', time: '', action: 'nav:journey', sticky: true});
  for (const post of posts) {
    if (post.user_id !== selfId || now - new Date(post.created_at).getTime() > WEEK) continue;
    const rs = (post.reactions || []).filter(r => r.user_id !== selfId), photos = (post.photoReactions || []).filter(r => r.user_id !== selfId);
    if (!rs.length && !photos.length) continue;
    const people = [...new Set([...photos.map(r => r.user_id), ...rs.map(r => r.user_id)])];
    const latest = photos.reduce((t, r) => Math.max(t, new Date(r.created_at).getTime() || 0), new Date(post.created_at).getTime());
    items.push({key: 'post:' + post.id, kind: 'reaction', icon: photos.length ? 'camera' : 'heart', tone: 'mint', names: people.map(nameOf), title: photos.length && !rs.length ? 'reagerade med en bild på' : 'hejade på', noun: postNoun(post), emoji: [...new Set(rs.map(r => r.kind))], photos: photos.length,
      parts: [...rs.map(r => `${post.id}|${r.user_id}|${r.kind}`), ...photos.map(r => `${post.id}|${r.user_id}|photo`)], time: new Date(latest).toISOString(), at: latest, action: 'nav:squad'});
  }
  const trained = members.filter(m => m.user_id !== selfId && m.trained_today);
  if (trained.length) items.push({key: 'trained', kind: 'squad', icon: 'dumbbell', tone: 'mint', names: trained.map(m => m.display_name || 'Någon'), title: trained.length === 1 ? 'har tränat idag' : 'har tränat idag', parts: trained.map(m => 'trained|' + new Date(now).toISOString().slice(0, 10) + '|' + m.user_id), time: '', at: now - 1, action: 'nav:squad'});
  return items.sort((a, b) => (b.sticky ? 1 : 0) - (a.sticky ? 1 : 0) || (b.at || 0) - (a.at || 0));
}

export const isNew = (item, seen) => !item.quiet && (item.sticky || (item.parts || [item.key]).some(p => !seen.has(p)));
export const unreadCount = (items, seen = readSeen()) => items.filter(i => isNew(i, seen)).length;
export function markSeen(items) { const seen = readSeen(); for (const i of items) if (!i.sticky) for (const p of i.parts || [i.key]) seen.add(p); writeSeen(seen); }
export const seenSet = readSeen;

export function createInbox({I, esc, button, emojiOf}) {
  function row(item, fresh) {
    const who = item.names ? (() => { const n = nameList(item.names); return `<strong>${esc(n.names)}</strong>${n.and ? ` <span>och</span> <strong>${esc(n.and)}</strong>` : ''}${n.more ? ` <span>och ${n.more} till</span>` : ''} `; })() : '';
    const line = item.kind === 'reaction' ? `${who}<span>${item.title} ${item.noun}</span> <span class="inbox-emoji" aria-hidden="true">${item.emoji.map(emojiOf).join('')}${item.photos ? '📸' : ''}</span>` : item.kind === 'squad' ? `${who}<span>${item.title}</span> 💪` : `<strong>${item.title}</strong>`;
    return `<button type="button" class="inbox-row ${fresh ? 'fresh' : ''} tone-${item.tone}" data-action="inbox:go:${item.action}"><span class="inbox-icon">${I(item.icon)}</span><span class="inbox-body"><span class="inbox-line">${line}</span>${item.text ? `<small>${item.text}</small>` : ''}${item.time ? `<small class="inbox-time">${when(item.time)}</small>` : ''}</span>${fresh ? '<i class="inbox-dot" aria-label="Ny"></i>' : I('chevron')}</button>`;
  }
  function html(items, {pushTip = ''} = {}) {
    const seen = readSeen(), now = items.filter(i => i.quiet), fresh = items.filter(i => isNew(i, seen)), old = items.filter(i => !i.quiet && !isNew(i, seen));
    if (!items.length) return `<div class="inbox-empty"><span class="inbox-empty-icon">${I('bell')}</span><h3>Allt är lugnt</h3><p>Här samlas reaktioner från ditt squad, uppdrag att hämta och påminnelser när din streak behöver dig.</p></div>${pushTip}`;
    return `${now.length ? `<div class="inbox-list inbox-now">${now.map(i => row(i, false)).join('')}</div>` : ''}${fresh.length ? `<p class="inbox-label">Nytt</p><div class="inbox-list">${fresh.map(i => row(i, true)).join('')}</div>` : ''}${old.length ? `<p class="inbox-label">Tidigare</p><div class="inbox-list">${old.map(i => row(i, false)).join('')}</div>` : ''}${pushTip}`;
  }
  return {html};
}

export function injectInboxCSS(extra = '') {
  if (typeof document === 'undefined' || document.getElementById('inbox-css')) return;
  const s = document.createElement('style'); s.id = 'inbox-css';
  s.textContent = `.bell-btn{position:relative}.bell-count{position:absolute;top:-3px;right:-4px;min-width:17px;height:17px;padding:0 5px;border-radius:99px;background:var(--gold);color:#2b2414;font:800 10px/17px Manrope,sans-serif;text-align:center;box-shadow:0 0 0 2px var(--bg);animation:bell-pop .45s cubic-bezier(.2,1.6,.4,1) both}.bell-btn.ringing .i{animation:bell-ring .9s ease both;transform-origin:50% 10%}@keyframes bell-pop{from{transform:scale(.2);opacity:0}}@keyframes bell-ring{0%,100%{transform:rotate(0)}15%{transform:rotate(16deg)}30%{transform:rotate(-13deg)}45%{transform:rotate(9deg)}60%{transform:rotate(-6deg)}75%{transform:rotate(3deg)}}
.inbox-label{font-size:10px;letter-spacing:1.6px;text-transform:uppercase;font-weight:700;color:var(--muted);margin:4px 0 10px}.inbox-label:not(:first-child){margin-top:22px}.inbox-now .inbox-row{border-color:#4d6f68}.inbox-list{display:flex;flex-direction:column;gap:8px}.inbox-row{display:flex;align-items:center;gap:13px;width:100%;text-align:left;padding:13px 14px;border-radius:15px;background:#1d2a2c;border:1px solid var(--line);color:var(--text);animation:inbox-in .35s ease both}.inbox-row:nth-child(2){animation-delay:.04s}.inbox-row:nth-child(3){animation-delay:.08s}.inbox-row:nth-child(n+4){animation-delay:.12s}.inbox-row.fresh{background:linear-gradient(120deg,#22393a,#1d2a2c 70%);border-color:#3f5d58}.inbox-row>.i{color:var(--muted);width:16px;height:16px}.inbox-row:active{transform:scale(.985);transition:transform 80ms}.inbox-icon{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;flex-shrink:0;background:#2a3f3d;color:var(--mint)}.tone-gold .inbox-icon{background:#3a3426;color:var(--gold)}.inbox-icon .i{width:18px;height:18px}.inbox-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}.inbox-line{font-size:13px;line-height:1.45}.inbox-line strong{font-weight:700}.inbox-body small{font-size:11px;color:var(--muted);line-height:1.5}.inbox-time{font-size:10px!important}.inbox-emoji{white-space:nowrap}.inbox-dot{width:9px;height:9px;border-radius:50%;background:var(--gold);flex-shrink:0;box-shadow:0 0 10px #e0c79966}.inbox-empty{text-align:center;padding:26px 10px 8px}.inbox-empty-icon{display:grid;place-items:center;width:58px;height:58px;margin:0 auto 14px;border-radius:50%;background:#22333233;border:1px solid var(--line);color:var(--mint)}.inbox-empty h3{margin-bottom:8px}.inbox-empty p{font-size:12px;color:var(--muted);line-height:1.7;max-width:300px;margin:0 auto}.inbox-tip{margin-top:22px;display:flex;gap:12px;align-items:center;padding:14px;border-radius:15px;border:1px dashed #46605b;font-size:12px;line-height:1.55;color:var(--muted)}.inbox-tip strong{color:var(--text);display:block;margin-bottom:2px}.inbox-tip .btn{margin-left:auto;flex-shrink:0}@media(max-width:700px){.top-actions>.bell-btn{display:grid;width:40px;height:40px;min-width:40px;}.top-actions>.bell-btn .i{width:21px;height:21px}.pill.quiet{padding:0;width:34px;height:34px;justify-content:center;border-radius:50%}.pill.quiet .pill-text{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}.pill.quiet{position:relative;flex-shrink:0}.mobile-brand .brand{white-space:nowrap}.pill.quiet .i{width:15px;height:15px}}.pill.saving .i{animation:pill-pulse 1s ease-in-out infinite}@keyframes pill-pulse{50%{opacity:.35}}.settings-group{font-size:10px;letter-spacing:1.6px;text-transform:uppercase;font-weight:700;color:var(--gold);margin:26px 0 2px}.modal-head+.settings-group{margin-top:0}.push-settings>div{width:100%}.settings-theme>h3{font-size:12px}.push-actions{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px}@keyframes inbox-in{from{opacity:0;transform:translateY(6px)}}@media(prefers-reduced-motion:reduce){.inbox-row,.bell-count,.bell-btn.ringing .i{animation:none}}` + extra;
  document.head.appendChild(s);
}
