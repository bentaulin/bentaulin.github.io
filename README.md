# Personlig dashboard

Personlig dashboard bygget med Astro og Cloudflare Pages. Dashboard og
datakilde-API-er er stengt bak Supabase-innlogging. Startsiden viser fortsatt
eksempelinnhold for private områder; ingen personlige data er koblet til ennå.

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
3. Kjør migrasjonen `supabase/migrations/20261225132700_dashboard_owner.sql`.
   Den oppretter `public.is_dashboard_owner()` for RLS-regler. Ingen
   datatabeller for personlige opplysninger finnes ennå; hver slik tabell må
   slå på RLS og bruke denne funksjonen i sine policies før data legges inn.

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