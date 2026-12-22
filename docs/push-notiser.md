# Push-notiser

Två sorters notiser:

1. **Streak-påminnelser** (skickas från servern, även när appen är stängd)
   - *Träning*: din träningsflamma slocknar ikväll (inget sparat pass igår eller idag, reglerna från 011).
   - *Vanor*: du har en vanestreak och dagens vanor är inte klara.
   - Högst en av varje sort per dag, tidigast vid vald tid (18–21, standard 19) i användarens tidszon.
2. **Pågående pass på låsskärmen** (visas av appen själv)
   - När man lämnar appen med ett styrke- eller konditionspass igång visas "Pågående pass · Startade 18:02 · 23 min hittills".
   - Notisen tas bort när man öppnar appen igen. En webbapp kan inte visa en tickande timer som en Live Activity i en riktig iOS-app, så tiden uppdateras varje gång man lämnar appen.

iPhone kräver att appen är tillagd på hemskärmen (iOS 16.4+) för webbnotiser. Användaren slår på dem under Inställningar → Notiser.

## Delar

| Del | Fil |
| --- | --- |
| Tabell, RPC:er och `push_due()` | `supabase/029_push_notifications.sql` |
| Timschema (pg_cron + pg_net) | `supabase/030_push_schedule.sql` |
| Edge Function som skickar | `supabase/functions/push-reminders/index.ts` |
| Inställningar + låsskärmsnotis | `src/push.js` |
| Visa notis / öppna appen vid tryck | service workern i `scripts/build.mjs` |

Den publika VAPID-nyckeln finns i `src/config.js` och i Edge Function. Den privata nyckeln och cron-hemligheten ligger **bara** i Supabase Vault (`push_vapid_private`, `push_cron_secret`) och läses av funktionen via `push_config()` (endast service role).

## Aktivera i Supabase (en gång, efter merge)

1. Kör `029_push_notifications.sql`.
2. Lägg in två hemligheter i Vault (SQL Editor):
   `select vault.create_secret('<privat VAPID-nyckel>','push_vapid_private');`
   `select vault.create_secret('<lång slumpad sträng>','push_cron_secret');`
3. Deploya Edge Function `push-reminders` med **Verify JWT av** (den kontrollerar själv `x-cron-secret`).
4. Kör `030_push_schedule.sql`.

Byter man VAPID-nycklar måste alla slå på notiserna igen.

## Reaktioner (037)

`supabase/037_reaction_push.sql` lägger en notis i `push_outbox` när någon i squadet reagerar på ditt inlägg, med emoji eller med en egen bild. Varje person och reaktion ger högst en notis per inlägg, och ditt eget tryck ger ingen. Triggern väcker Edge Function `push-reminders` direkt via pg_net med kroppen `{"only":"outbox"}`, så notisen kommer inom några sekunder. Timkörningen skickar också det som eventuellt blivit kvar.

Under Inställningar → Notiser kan reaktionsnotiser slås av (`set_push_reactions`). Efter att 037 är körd behöver `push-reminders` deployas om, eftersom den nu även läser `push_outbox_due()`.

## Vilotimer, squadträning, veckosammanfattning och vanepåminnelser (041)

`supabase/041_rest_and_squad_push.sql` lägger till två notiser som går genom samma `push_outbox` och Edge Function (ingen ändring i funktionen behövs):

- **Vilan är slut**: iPhone fryser en webbapps timers när den inte syns, så en vilotimer som tar slut med låst skärm hördes aldrig. När en vila startar bokar appen en notis med `schedule_rest_push(sekunder)`. Är appen fortfarande öppen strax innan vilan tar slut avbokas den (`cancel_rest_push()`) och appen ringer själv. Högst en väntande vilonotis per person; notiser som blivit mer än två minuter sena slängs. Ett pg_cron-jobb (`push-rest`, var 5:e sekund) väcker Edge Function bara när en vilonotis är due (`arc_push_rest_due()`).
- **Någon i squadet har tränat**: när ett automatiskt "… klart"-inlägg skapas får de andra i squadet "Maya har tränat 💪", högst en per person och dag. Slås av med `set_push_squad(false)`.
- **Veckosammanfattning**: på söndagar vid vald påminnelsetid, "Din vecka ✨ · 3 pass och 5 perfekta dagar". Köas av pg_cron-jobbet `push-weekly` (minut 2 varje timme, `arc_queue_weekly()`), högst en per person och vecka. Slås av med `set_push_weekly(false)`.
- **Vanepåminnelser**: i en vanas ark väljer man en tid ("remind": "21:00" på vanan, plus "remindText" med namnet på det språk den sattes). pg_cron-jobbet `push-habits` (varje minut, `arc_queue_habit_reminders()`) skickar namnet som notis de dagar vanan gäller, om den inte redan är klar. Högst en per vana och dag; mer än tio minuter sena hoppas över.

Under Inställningar → Ljud och notiser kan varje sort slås av och på, och "Skicka en testnotis" visar en notis direkt på enheten.

Aktivera: kör `041_rest_and_squad_push.sql` i SQL Editor. Den schemalägger själv cron-jobben (`push-rest`, `push-weekly`, `push-habits`) om pg_cron finns (kräver pg_cron 1.5+, vilket Supabase har).

## Notiscentret i appen

Klockan i toppen (`src/inbox.js`) samlar det som redan finns i appen: reaktioner på dina inlägg, squadkompisar som tränat idag, uppdrag och belöningar att hämta, streak i fara och ett pågående pass. Det som har setts sparas på enheten (`arc-inbox-seen`). När en push kommer medan appen är öppen skickar service workern ett meddelande så att flödet hämtas om och klockan tänds direkt.
