// Privacy policy and account deletion (GDPR): what Beyond Self stores and why, and how a user removes it all.
// The text is written in Swedish like the rest of the app; English lives in src/i18n-en.js.
// Contact details for the data controller come from config.privacyContact (an e-mail address or a link).

export function privacyHTML({contact = ''} = {}) {
  const section = (title, items) => `<h3 class="space">${title}</h3><ul class="privacy-list">${items.map(x => `<li>${x}</li>`).join('')}</ul>`;
  return `<p class="intro">Beyond Self är en app för vanor, träning och ditt squad. Här står vad vi sparar, varför och vad du kan göra med det.</p>`
    + section('Det här sparas', [
      'Ditt Google-konto vid inloggning: namn, e-postadress och ett konto-id.',
      'Din profil: namn, titel, presentation, profilbild, karaktär och språk.',
      'Din journal: vanor, avbockningar, träningspass, cardio, sport, mål, utmaningar och XP.',
      'Det du själv anger om kroppen: vikt, längd, mått och kroppsbilder.',
      'Privata anteckningar: tacksamhetsjournal, reflektioner och privata mål.',
      'Squad och vänner: medlemskap, inlägg, bilder, reaktioner och vänförfrågningar.',
      'Om du slår på påminnelser: en adress för push-notiser och vilken tid du vill bli påmind.',
    ])
    + section('Varför', [
      'För att appen ska fungera: spara dina framsteg och visa dem på alla dina enheter.',
      'För att ditt squad och dina vänner ska se det du väljer att dela.',
      'Vi visar ingen reklam, säljer inga uppgifter och använder ingen spårning eller analys från tredje part.',
    ])
    + section('Vem ser vad', [
      'Kroppsbilder, mått, tacksamhetsjournal, reflektioner och privata mål ser bara du.',
      'Ditt squad ser ditt namn, din profilbild, nivå, streak och det du delar i flödet.',
      'Dina vänner ser en sammanfattning av din profil.',
    ])
    + section('Var och hur länge', [
      'Uppgifterna lagras hos Supabase, en molndatabas, och skyddas så att bara rätt personer kan läsa dem.',
      'Inställningar och ett utkast av din journal sparas också på enheten, så att appen fungerar utan nät.',
      'Vi sparar uppgifterna tills du raderar ditt konto. Då tas allt bort.',
      'Vikt och kroppsbilder är hälsouppgifter. De sparas bara om du själv fyller i dem, och du kan ta bort dem när du vill.',
    ])
    + section('Dina rättigheter', [
      'Ladda ner allt du sparat: Inställningar → Din data → Exportera.',
      'Ändra eller ta bort enskilda uppgifter direkt i appen.',
      'Radera ditt konto och allt som hör till det: Inställningar → Radera konto.',
      'Du kan klaga hos Integritetsskyddsmyndigheten (IMY) om du tycker att vi hanterar dina uppgifter fel.',
    ])
    + (contact ? `<p class="fitness-hint space">Frågor om dina uppgifter: <a href="${/^https?:/.test(contact) ? contact : 'mailto:' + contact}" target="_blank" rel="noopener noreferrer">${contact}</a></p>` : '');
}

export function deleteAccountHTML({mode, form, button}) {
  const cloud = mode === 'cloud';
  return `<p class="intro">${cloud
    ? 'Ditt konto och allt som hör till det tas bort för gott: profil, journal, träning, kroppsdata, bilder, inlägg, reaktioner, vänner och påminnelser. Det går inte att ångra.'
    : 'All data för den här expeditionen tas bort från enheten. Det går inte att ångra.'}</p>`
    + (cloud ? '<p class="fitness-hint">Har du skapat ett squad går det vidare till den medlem som gick med först. Är du ensam i det tas squadet bort.</p>' : '')
    + '<p class="fitness-hint">Vill du spara något först? Exportera din data under Inställningar → Din data.</p>'
    + form('delete-account-form', '<label>Skriv RADERA för att bekräfta<input name="confirm" autocomplete="off" autocapitalize="characters" required></label>', 'Radera för gott')
    + button('Avbryt', 'close', 'btn ghost full space');
}

export const confirmed = v => ['RADERA', 'DELETE'].includes(String(v || '').trim().toUpperCase());

export const PRIVACY_CSS = '.privacy-list{margin:6px 0 0;padding-left:18px;display:grid;gap:6px;color:var(--muted);font-size:13px;line-height:1.6}.btn.danger{color:#ff8a7a;border-color:#ff8a7a55}';
export function injectAccountCSS(doc = globalThis.document) {
  if (!doc || doc.getElementById('account-css')) return;
  const el = doc.createElement('style'); el.id = 'account-css'; el.textContent = PRIVACY_CSS; doc.head.appendChild(el);
}
