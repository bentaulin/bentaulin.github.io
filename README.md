# Personlig dashboard

Personlig dashboard bygget med Astro og Cloudflare Pages. Dashboard og datakilde-API-er er stengt bak Supabase-innlogging. Formue,
turlogg, mål, gjøremål, nedtellinger og snarveier kan redigeres i dashboardet
og lagres privat i Supabase.

## Lokal utvikling

```sh
npm install
npm run dev
```

`npm run dev` bygger Astro-siden og starter Cloudflare Pages lokalt, slik at
innloggingsbeskyttelsen faktisk gjelder under utvikling. Opprett en lokal
`.dev.vars` (den er ignorert av Git):

```sh
SUPABASE_URL=https://<prosjekt-id>.supabase.co
SUPABASE_ANON_KEY=<anon-key>
DASHBOARD_OWNER_EMAIL=<din-e-post>
```

Ikke legg ekte verdier i repoet. `npm run dev:pages` er et alias for samme
beskyttede lokale oppsett. Funksjonene kan valideres med `npm test`;
produksjonsbygget kjøres med `npm run build`.

## Cloudflare Pages

- Byggkommando: `npm run build`
- Byggemappe: `dist`
- Pages Functions ligger under `functions/`.
- Sett `SUPABASE_URL` og `DASHBOARD_OWNER_EMAIL` som miljøvariabler og
  `SUPABASE_ANON_KEY` som Cloudflare secret i både Production og Preview.
- Ikke sett `SUPABASE_SERVICE_ROLE_KEY`; appen trenger den ikke.

## Supabase-innlogging

1. Opprett én eierbruker i Supabase Auth med e-post/passord. Deaktiver åpne
   registreringer, og behold e-post/passord som innloggingsmetode.
2. Sett `app_metadata.dashboard_owner` til JSON-verdien `true` for denne
   brukeren i Supabase. Innloggingen krever både denne admin-styrte markøren
   og e-postadressen i `DASHBOARD_OWNER_EMAIL`; `user_metadata` brukes ikke.
3. Kjør migrasjonene i `supabase/migrations/` i datoorden. Den første
   oppretter `public.is_dashboard_owner()`; den andre oppretter dashboardets
   tabeller og eierbegrensede RLS-regler.

```sql
update auth.users
set raw_app_meta_data =
  coalesce(raw_app_meta_data, '{}'::jsonb) || '{"dashboard_owner": true}'::jsonb
where id = '<AUTH_USER_UUID>';
```

Bytt ut plassholderen med UUID-en til eierbrukeren fra Supabase Auth.
Endringer i `app_metadata` krever at du logger inn på nytt for å få en
oppdatert økt.

Passord og Supabase-nøkler sendes bare til Pages Functions over HTTPS.
Sesjonscookies er `HttpOnly`, `Secure`, `SameSite=Lax`; tilgang verifiseres
mot Supabase Auth, og ugyldige eller utløpte økter får ikke tilgang.

## Dashboarddata

Kjør også den nye migrasjonen
`supabase/migrations/20261225145000_dashboard_data.sql` i Supabase SQL Editor
før du bruker redigeringsknappene. Den oppretter tabeller for formuesposter,
turer, mål, oppgaver, nedtellinger og snarveier. Alle tabellene har RLS aktivert
og krever både eierens bruker-ID og den admin-styrte eiermerkingen.

Bruk **Legg til beløp**, **Loggfør tur**, **Nytt mål**, **Ny oppgave**,
**Ny nedtelling** og **Legg til lenke** i dashboardet. Hver registrering kan
endres eller slettes. Oppgaver kan også krysses av. Formue summeres med siste
registrerte verdi per kategori; tidligere registreringer beholdes for
utviklingsgrafen. Beløp kan skjules i nettleseren.

Dashboardets data-API bruker eierens Supabase access token sammen med
`SUPABASE_ANON_KEY`; ingen service-role-nøkkel brukes. Hvis tabellene mangler
eller migrasjonen ikke er kjørt, viser dashboardet en tydelig lagringsfeil.

## Eksterne datakilder

- Vær, soloppgang og solnedgang: [MET Norway](https://www.met.no/). Prognoser
  mellomlagres i 30 minutter og soltider per lokal dato i 24 timer.
- Snø- og anleggsforhold: [Fnugg.no](https://fnugg.no/), Myrkdalen (ID 8).
  Data mellomlagres i 10 minutter.
- Regionalt skredvarsel: [Varsom / NVE](https://www.varsom.no/), region Voss
  (ID 3031). Data mellomlagres i 30 minutter. Et manglende varsel vises
  uttrykkelig; det tolkes ikke som lav faregrad.

Hvis en kilde feiler etter at mellomlagrede data er utløpt, kan dashboardet
vise sist lagrede data i opptil seks ganger den vanlige mellomlagringstiden og
merker dem som utdaterte.