# Lansering till allmänheten – checklista

Det här måste en människa göra innan appen släpps publikt. Koden är förberedd. Stegen nedan görs i Google, Supabase och GitHub.

## 1. Databasen (Supabase → SQL Editor)
- Kör alla migrationer som saknas, i nummerordning. Inställningar i appen visar vilka som saknas, och `select public.schema_status();` visar samma sak i SQL Editor.
- Kontrollera att även `040_delete_account.sql` är körd. Utan den kan användare inte radera sina konton, vilket GDPR kräver.

## 2. Integritet (GDPR)
- Fyll i `privacyContact` i `src/config.js` med en e-postadress eller länk dit användare kan vända sig med frågor om sina uppgifter. Adressen visas i integritetspolicyn.
- Läs igenom texten i `src/account-ui.js` och kontrollera att den stämmer med hur ni driver appen. Lägg till ert namn eller er förening som personuppgiftsansvarig om ni vill.
- Kontrollera vilken region Supabase-projektet ligger i (Project Settings → General). En EU-region är enklast med GDPR.

## 3. Google-inloggning
- Google Cloud Console → OAuth consent screen. Sätt appen i **Production** (Publish app), annars kan bara testanvändare logga in. Ange appnamn, logga, länk till integritetspolicyn och supportadress.
- Kontrollera att den publika adressen (GitHub Pages eller egen domän) finns under Authorized JavaScript origins och att Supabase callback-URL finns under Authorized redirect URIs.
- Supabase → Authentication → URL Configuration: Site URL och Redirect URLs ska peka på den publika adressen.

## 4. Supabase-planen
- På gratisplanen pausas projektet efter en tids inaktivitet och lagringen är begränsad (bilder). Inför en publik lansering bör ni överväga Pro-planen och slå på dagliga backuper.
- Authentication → Rate limits: behåll standardgränserna för inloggning.

## 5. Push-notiser
- Följ `docs/push-notiser.md`: VAPID-nycklar i Vault, Edge Function `push-reminders` deployad och schemaläggningen från migration 030 igång.

## 6. Sista kontrollen
- Öppna appen i ett privat fönster på en iPhone och en Android-telefon. Logga in med ett nytt Google-konto, gör onboarding, spara ett pass, skapa ett squad, dela, och radera sedan kontot. Kontrollera efteråt i Supabase att användaren är borta.
