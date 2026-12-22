// Habit reminders: pick a time in the habit's sheet and the server sends a push at that time on the
// habit's days, if it is not done yet (supabase/041, arc_queue_habit_reminders). Stored on the habit as
// "remind" ("21:00") and "remindText" (the habit's name in the language it was set in).
const TIMES = Array.from({length: 36}, (_, i) => { const m = 5 * 60 + 30 + i * 30; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 ? '30' : '00'}`; });

export function remindHTML(h, {I, button, esc, mode, pushOn}) {
  const times = h.remind && !TIMES.includes(h.remind) ? [...TIMES, h.remind].sort() : TIMES;
  const note = mode !== 'cloud' ? 'Påminnelser kräver ett konto.' : !pushOn ? 'Slå på notiser för att få påminnelsen på låsskärmen.' : h.remind ? 'De dagar vanan gäller, om den inte redan är klar.' : 'En notis vid en tid som passar dig.';
  return `<div class="habit-remind"><span class="habit-remind-icon">${I('bell')}</span><div class="habit-remind-text"><strong>Påminnelse</strong><small>${note}</small></div>
    <select data-remind="${esc(h.id)}" aria-label="Påminnelsetid" ${mode === 'cloud' ? '' : 'disabled'}><option value="">Av</option>${times.map(t => `<option value="${t}" ${t === h.remind ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    ${mode === 'cloud' && !pushOn && h.remind ? button(I('bell') + ' Slå på notiser', 'push:on', 'btn secondary full space') : ''}`;
}

export function installRemind({commit, translate, lang, toast, feel}) {
  document.addEventListener('change', async e => {
    const sel = e.target.closest?.('select[data-remind]'); if (!sel) return;
    const id = sel.dataset.remind, value = sel.value;
    try {
      await commit(s => { const h = s.habits.find(x => x.id === id); if (!h) return; if (value) { h.remind = value; h.remindText = lang() === 'en' ? translate(h.name, 'en') : h.name; } else { delete h.remind; delete h.remindText; } });
      feel(value ? 'toggle' : 'untick');
      toast(value ? `Påminnelse kl ${value}.` : 'Påminnelsen är borttagen.');
    } catch (err) { toast(err?.message || 'Påminnelsen kunde inte sparas.'); }
  });
}

export const remindCSS = `.habit-remind{display:flex;align-items:center;gap:12px;margin-top:22px;padding:14px;border:1px solid var(--line);border-radius:15px;background:#1d2a2c}.habit-remind-icon{width:36px;height:36px;border-radius:11px;display:grid;place-items:center;background:#2a3f3d;color:var(--mint);flex-shrink:0}.habit-remind-icon .i{width:17px;height:17px}.habit-remind-text{flex:1;min-width:0}.habit-remind-text strong{display:block;font-size:13px}.habit-remind-text small{display:block;color:var(--muted);font-size:11px;line-height:1.5;margin-top:3px}.habit-remind select{background:#101b1d;border:1px solid #354b48;border-radius:10px;color:var(--text);min-height:40px;padding:0 10px;font-size:14px}.mini-remind{display:inline-flex;align-items:center;gap:3px;color:var(--muted)}.mini-remind .i{width:11px;height:11px}`;
