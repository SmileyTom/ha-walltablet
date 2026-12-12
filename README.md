# Walltablet

Ressourcenschonende Kiosk-Web-App für ein Wand-Tablet, die ein umfangreiches
Home-Assistant-Dashboard ersetzt. Läuft als eigener Bereich im vorhandenen
Apache/PHP-Container (`mein-php-web`), ohne eigenen Node-Server, ohne
Datenbank, ohne Framework.

Entwickelt und getestet auf: **Samsung Galaxy Tab A (SM-T585)**, Android
12 (LineageOS), 1920×1200, 1,8 GB RAM — angezeigt über die **Fully Kiosk
Browser** App.

## Inhalt

- [Architektur](#architektur)
- [Sicherheitsmodell](#sicherheitsmodell)
- [Installation](#installation)
- [Eigenen eingeschränkten HA-Benutzer anlegen](#eigenen-eingeschränkten-ha-benutzer-anlegen)
- [Home-Assistant-Objekte](#home-assistant-objekte-phase-3)
- [Fully-Kiosk-Einrichtung](#fully-kiosk-einrichtung)
- [Einen 5./6. Button hinzufügen](#einen-56-button-hinzufügen)
- [Kalender-Chip (Termine)](#kalender-chip-termine)
- [NVR-Kameras und Kamera-Archiv](#nvr-kameras-und-kamera-archiv)
- [Tests](#tests)
- [Update / Rollback](#update--rollback)
- [Helios-Standalone-Integration](#helios-standalone-integration)
- [Bekannte Einschränkungen](#bekannte-einschränkungen)

## Architektur

```
walltablet/
  public/            <- einzig über Apache erreichbarer Ordner (Alias /walltablet)
    index.html, app.js, styles.css
    api/             state.php, action.php, backgrounds.php, media.php, helios/*
    helios/          engine.js (gebaut), host.js, hud.js
  src/               PHP-Kernklassen (nicht webzugänglich)
  config/            config.php (Secrets NUR per ENV), config.example.php
  cache/             State-/Bild-Cache (nicht webzugänglich)
  vendor/helios-src/ unveränderte Helios-Engine-Quellen (GPL-3.0, siehe NOTICE.md)
  build-helios/      Build-only Vite-Workspace für vendor/helios-src -> public/helios/engine.js
  tests/             PHP-Testsuite (kein PHPUnit-Overhead)
```

Das Tablet lädt **eine** URL (`/walltablet/`) und wechselt intern zwischen
fünf Ebenen (dashboard/slideshow/helios/message/blank), gesteuert über
Home-Assistant-Helper. Es navigiert nie zu einer HA-Dashboard-URL, lädt nie
das volle HA-Frontend und hält keinen HA-Token im Browser — die PHP-API ist
der einzige Ort, an dem der Token verwendet wird.

## Sicherheitsmodell

**Annahme: Diese App ist nur im vertrauenswürdigen LAN erreichbar**
(`http://<container-host>:8080/walltablet/`). Sie enthält:

- keine Benutzeranmeldung,
- eine feste, serverseitige Allowlist für alle steuerbaren Aktionen,
- einen einfachen Origin-Check gegen Cross-Site-POSTs (siehe `action.php`),
  der aber **kein** Ersatz für echten CSRF-Schutz mit Session-Token ist.

**Falls dieser Container jemals über einen Reverse Proxy oder das Internet
erreichbar gemacht wird**, sind mindestens zusätzlich nötig: HTTP-Basic-Auth
oder ein Auth-Proxy vor `/walltablet/`, TLS, und ein echtes CSRF-Token statt
des reinen Origin-Checks. Das ist in dieser Installation *nicht* umgesetzt.

`src/`, `config/`, `cache/`, `vendor/`, `build-helios/` liegen bewusst
**außerhalb** von Apache's `DocumentRoot` (siehe
`docker/apache-walltablet.conf`) — nicht nur per `.htaccess`-Deny, sondern
weil sie nie unter einem von Apache bedienten Pfad liegen. Das
sicherheitskritische, PIN-geschützte `access.php` (Hoftor) bleibt davon
komplett unberührt.

## Installation

### 1. Voraussetzungen

- Der vorhandene `mein-php-web`-Container (PHP 8.3, Apache).
- Ein Foto-/Video-Ordner für die Diashow (hier bereits vorhanden:
  `/pfad/zu/den/fotos`).
- Ein Home-Assistant-Zugangstoken eines **eingeschränkten** Benutzers (siehe
  unten) — niemals dein persönliches Admin-Konto.

### 2. Secrets konfigurieren

```bash
cd "/pfad/zum/stack/walltablet/config"
cp .env.example .env
# .env editieren: HA_BASE_URL (aus Container-Sicht erreichbar, z.B.
# http://<homeassistant-ip>:8123) und HA_TOKEN eintragen.
```

`config/.env` und `config/config.php` sind in `.gitignore` und werden nie
versioniert. `config/config.php` selbst enthält **keine** Secrets (nur
Entity-Zuordnungen) — Token und Basis-URL kommen ausschließlich aus `.env`
über Docker's `--env-file`.

### 3. Container neu bauen und starten

Das Dockerfile wurde um zwei Dinge ergänzt (siehe Diff unten):
die `gd`-PHP-Extension (Bildskalierung) und die Apache-Alias-Konfiguration
für `/walltablet`. Bind-Mounts kommen für den Fotoordner und den App-Code
hinzu — dein bisheriger Rebuild-Ablauf bleibt sonst identisch:

```bash
cd '/pfad/zum/stack'
docker stop mein-php-web && docker rm mein-php-web
docker build -t mein-php-web .
docker run -d -p 8080:80 \
  -v "$(pwd)/walltablet:/var/www/walltablet" \
  -v "/pfad/zu/den/fotos:/var/www/walltablet-photos:ro" \
  --env-file "$(pwd)/walltablet/config/.env" \
  --name mein-php-web mein-php-web
```

**Hinweis:** `docker stop`/`docker rm` beendet kurzzeitig auch das
bestehende, PIN-geschützte `access.php` (Hoftor). Führe den Rebuild zu
einem Zeitpunkt aus, in dem das unkritisch ist — der eigentliche Neustart
dauert nur wenige Sekunden.

Danach prüfen:

```bash
curl -s http://localhost:8080/walltablet/health.php | python3 -m json.tool
curl -s http://localhost:8080/walltablet/ -o /dev/null -w '%{http_code}\n'   # 200
curl -s http://localhost:8080/access.php -o /dev/null -w '%{http_code}\n'    # weiterhin erreichbar
curl -s http://localhost:8080/walltablet/src/Config.php -o /dev/null -w '%{http_code}\n'  # 403/404 erwartet
```

### Rand bei Fotos, die das Tablet nicht ausfüllen

Ein Foto wird immer vollständig gezeigt. Was es vom Bildschirm frei lässt,
füllt die Diashow wahlweise

- **unscharf** – mit dem Foto selbst, formatfüllend, stark weichgezeichnet und
  leicht abgedunkelt,
- **durchschnittsfarbe** – mit der Durchschnittsfarbe des Fotos,
- **schwarz** – wie bisher.

Umgeschaltet wird in Home Assistant über einen `input_select` mit genau diesen
drei Optionen, eingetragen als `control_entities.image_background` (z. B.
`input_select.walltablet_bildrand`). Die Änderung gilt ab dem nächsten Foto.
Ohne Helper – oder wenn er nicht erreichbar ist – gilt
`slideshow.image_background` aus `config.php` (`blur`, `average`, `black`;
Standard ist `blur`).

Der Rand wird **auf dem Server** eingerechnet, nicht im Browser: `media.php`
liefert mit `&bg=blur` bzw. `&bg=average` ein fertiges Bild in
`max_width`×`max_height` (das Foto in der Mitte, der Rest gefüllt). Das Tablet
zeigt weiterhin nur ein einzelnes Bild, die Überblendung kostet es nicht mehr
als vorher. Dafür ist der Rand auf diese Auflösung festgelegt: `max_width` und
`max_height` sollten der Auflösung des Tablets entsprechen, auf einem
Bildschirm mit anderem Seitenverhältnis bleibt ein schmaler schwarzer Rest.
Videos behalten den schwarzen Rand.

Jede Variante liegt als eigene Datei im Cache und entsteht, wenn ein Foto zum
ersten Mal in diesem Modus gezeigt wird (einmalig ca. 0,1–0,3 s auf dem
Server). Fotos, die den Bildschirm ohnehin ausfüllen, bekommen keine zweite
Datei.

### 4. Diashow-Cache leeren (nur falls nötig)

`cache/backgrounds/` wird automatisch befüllt. Zum Erzwingen eines
kompletten Neuaufbaus (z.B. nach großen Änderungen im Fotoordner):

```bash
rm -rf "/pfad/zum/stack/walltablet/cache/backgrounds"/*
```

## Eigenen eingeschränkten HA-Benutzer anlegen

1. Home Assistant → Einstellungen → Personen → Person hinzufügen, z.B.
   „Walltablet". **Kein** Administrator.
2. Anmelden als dieser Benutzer (oder per „Als Benutzer anmelden" falls
   verfügbar) → Profil → unten „Long-Lived Access Tokens" → Token erstellen.
3. Diesen Token in `config/.env` als `HA_TOKEN` eintragen.
4. Empfehlung: Sichtbarkeit/Berechtigungen dieses Benutzers so weit wie die
   HA-Version es erlaubt einschränken. Home Assistant kennt aktuell keine
   feingranulare Entity-Level-Berechtigung für Nicht-Admins — die
   eigentliche Einschränkung passiert serverseitig in `action.php`
   (feste Allowlist), nicht über HA-Berechtigungen allein.

## Home-Assistant-Objekte (Phase 3)

**Noch nicht angelegt** — folgt erst nach deiner Freigabe. Geplant, alle mit
Präfix `walltablet_`:

| Helper | Typ | Zweck |
|---|---|---|
| `input_select.walltablet_mode` | input_select | `dashboard`/`slideshow`/`helios`/`message`/`blank` |
| `input_text.walltablet_message_title` | input_text | Titel der Hinweisnachricht |
| `input_text.walltablet_message` | input_text | Nachrichtentext (max. 255 Zeichen — siehe unten) |
| `input_text.walltablet_message_color` | input_text | Akzentfarbe (z.B. `#e5484d`) |
| `input_text.walltablet_message_icon` | input_text | Emoji/Icon-Zeichen |
| `input_datetime.walltablet_message_until` | input_datetime | Ablaufzeitpunkt der Nachricht |
| `input_number.walltablet_revision` | input_number | Wird bei jeder relevanten Anzeigeänderung erhöht |
| `input_boolean.walltablet_buttons_visible` | input_boolean | Overlay (Temperatur/Buttons) auch in Diashow/Helios zeigen |

**Zu `input_text.walltablet_message`:** Home Assistant hat keinen nativen
Helfer-Typ für Text jenseits von `input_text` (hart auf 255 Zeichen
begrenzt — siehe HA-Quellcode-Validator, keine Konfigurationsoption dafür).
255 Zeichen reichen für eine kurze, auf einen Blick lesbare Kiosk-Meldung
komfortabel aus; eine „robustere" native Alternative existiert schlicht
nicht. Sollte das je nicht reichen, wäre die nächste Eskalationsstufe ein
kleiner eigener PHP-Endpunkt mit einer flachen Datei/SQLite als Ablage,
angestoßen per `shell_command`/Webhook — bewusst nicht vorab gebaut, weil
dafür aktuell kein Bedarf besteht.

Geplante Scripts (lösen die jeweilige Aktion aus, erhöhen dabei
`walltablet_revision`):

- `script.walltablet_show_dashboard`
- `script.walltablet_show_slideshow`
- `script.walltablet_show_helios`
- `script.walltablet_show_message` (Felder: title, message, color, icon, duration)
- `script.walltablet_clear_message`
- `script.walltablet_blank`

### Beispielautomationen (Bausteine, nicht vorab angelegt)

1. **Warnmeldung bei wichtigem Ereignis** — Trigger: dein Ereignis (z.B.
   Rauchmelder). Aktion: `script.walltablet_show_message` mit passendem
   Titel/Farbe/Dauer aufrufen.
2. **Helios tagsüber zeitgesteuert zeigen** — Trigger: `time` (z.B. 10:00).
   Aktion: `script.walltablet_show_helios`. Zweite Automation mit `time`-
   Trigger (z.B. 10:05) ruft `script.walltablet_show_dashboard`.
3. **Nachts blank, morgens dashboard** — zwei Automationen mit `time`-
   Triggern (z.B. 23:00 → `script.walltablet_blank`, 06:30 →
   `script.walltablet_show_dashboard`).

Alle drei folgen dem in der HA-Best-Practices-Skill dokumentierten Muster
(native `time`-Trigger statt Template, `mode: single` für einmalige
Aktionen) und werden — wie alle anderen HA-Objekte — erst nach deiner
expliziten Freigabe in Phase 3 angelegt.

## Fully-Kiosk-Einrichtung

Am SM-T585 in der Fully-Kiosk-App:

1. **Web App URL**: `http://<container-host>:8080/walltablet/`
2. **Kiosk Mode**: An
3. **Motion detection / Acoustic detection / Movement detection**: Aus
   (spart Ressourcen bei 1,8 GB RAM Gesamtspeicher)
4. **Screen Always On** bzw. Wakelock passend zur gewünschten
   Dauerbetriebsart setzen
5. Pull-to-Refresh/Zoom sind bereits clientseitig unterbunden
   (`touch-action: none`, `user-scalable=no` in `index.html`/`styles.css`)
6. Browser-Cache bei größeren App-Updates einmalig leeren (Fully-Kiosk-
   eigener Button, siehe Fully Remote Admin)

## Einen 5./6. Button hinzufügen

Ausschließlich über die serverseitige Allowlist in `config/config.php`
(nicht in `config.example.php`, sonst geht die Änderung beim nächsten
Kopieren verloren):

```php
'buttons' => [
    // ... bestehende Einträge ...
    'mein_neuer_button' => [
        'label'   => 'Anzeigename',
        'kind'    => 'light_toggle', // oder 'input_boolean_toggle' / 'automation_trigger'
        'entity'  => 'light.irgendein_licht',
        'confirm' => false,
    ],
],
```

Kein Rebuild nötig — `config.php` wird bei jedem Request neu gelesen (kein
OPcache-Problem, da `require` pro Request in einem frischen Prozess läuft).
Ein einfacher Browser-Reload des Tablets genügt.

## NVR-Kameras und Kamera-Archiv

**NVR-Kameras** (ohne HA-Entität) stehen in `camera_motion.cameras` mit
`'nvr_channel' => N` statt `camera_entity`. Ihr Standbild holt
`camera_snapshot.php` beim `cameras-archive`-Dienst
(`camera_motion.nvr_snapshot_url`), der dafür den kleinen Live-Unterstream
(800×448) dekodiert, solange Bilder abgerufen werden. Das erste Bild braucht
bis zu ~2 s, danach kommt etwa eines pro Sekunde. Ohne `trigger_entities`
erscheinen sie nur über ihren Kamera-Button, nicht bei Bewegung. Das Raster
zeigt bis zu 6 Kameras gleichzeitig. Bei mehreren Kameras zeigt ein Tipp auf
eine Kachel nur noch diese. `camera_motion.camera_groups` legt Gruppen-Buttons
an (`label` z. B. nur ein Icon, `title` als Name), die genau ihre Kameras
zeigen; „✕“ vor den Gruppen-Buttons schaltet alle aus und erscheint nur,
solange mehr als eine Kamera zu sehen ist. `'tall' => true` gibt einer
Hochkant-Kamera bei 3 oder 5 Kacheln zwei Felder übereinander. Mit `'icon'`
zeigt der Kamera-Button nur dieses Icon (das `label` bleibt Tooltip und
Kachel-Beschriftung).

**PTZ-Positionen** (`camera_motion.cameras.*.ptz`) bedient man wie in der
Kamera-App: Ist die Kamera allein zu sehen, stehen ihre Positionen als eine
Zeile über der Kamera-Leiste und lassen sich seitlich wischen. Bei mehreren
Kacheln hat die Kamera einen runden Fadenkreuz-Button, der die Positionen über
dem Bild aufklappt; ein Tipp daneben oder 10 s ohne Eingabe schließen sie
wieder. Die zuletzt auf diesem Tablet gewählte Position ist gelb markiert.

**Kamera-Archiv**: `archive.url` (z. B. `https://…:8443/cameras/?tablet#archiv`)
blendet unten den Button „📼 Archiv“ ein. Er öffnet die Kamera-App als
eigene Ebene in einem iframe, der erst beim Öffnen geladen und beim Schließen
wieder entfernt wird. Diashow und Kamera-Standbilder pausieren solange. Nach
`archive.auto_close_minutes` (Standard 15) schließt sie sich von selbst, eine
Nachricht oder der Schwarz-Modus schließt sie sofort. Die Kamera-App muss das
Einbetten erlauben (`frame-ancestors` mit der Tablet-Adresse).

**Notiz mit Archiv-Link**: Steht in `control_entities.note_center_link`
(`input_text.walltablet_note_center_link`) ein Link-Teil wie
`date=2026-11-29&t=1795944380&cams=unifi:einfahrt,nvr:0`, bekommt die
mittlere Notiz ein 📼 und öffnet beim Antippen das Archiv genau dort.
`state.php` lässt nur Zeichen durch, die in so einem Link vorkommen.

## Kalender-Chip (Termine)

Oben rechts, nach den Kamera-Chips, zeigt ein weiterer Chip Termine von
heute und den nächsten Tagen (Standard: 2 Tage, also 3 Tage Fenster
insgesamt). Bei mehreren Terminen wechselt der Chip alle paar Sekunden
zum nächsten (Standard 5s); ein Tap öffnet die vollständige, nach Tag
gruppierte Übersicht. Beides ist in `config.php` einstellbar, siehe
`calendars.chip_rotation_seconds`/`chip_max_chars`.

Zwei Kalenderquellen sind vorgesehen:

- ein **lokaler** HA-Kalender, ausschließlich für Müllabfuhrtermine —
  dessen Ort wird serverseitig (`CalendarDataMapper`) immer verworfen,
  unabhängig davon, ob der Kalendereintrag selbst einen trägt
  (`show_location: false`),
- ein **Remote-Kalender** (z. B. Google) für alle anderen Termine — hier
  wird der Ort mit angezeigt (`show_location: true`).

Weitere Quellen lassen sich in `config.php` unter `calendars.sources`
hinzufügen, ohne `app.js`/`CalendarDataMapper` anzufassen. Läuft technisch
über HA's Calendar-API (`GET /api/calendars/{entity_id}?start=...&end=...`)
— das liefert echte Terminlisten, anders als ein einfacher Entity-State
(der bei `calendar.*`-Entities nur den *einen* nächsten Termin kennt).

**Performance:** bewusst über einen eigenen Endpoint (`api/calendar.php`)
mit eigenem, langsamem Server-Cache (Standard 15 Min., `calendars.cache_ttl`)
gelöst, komplett getrennt vom 4-Sekunden-Hauptpoll (`state.php`) — eine
Kalender-Zeitraumabfrage ist teurer als ein einfacher State-Read, und
Termine ändern sich nicht minütlich. Die Rotation im Chip selbst ist
reines Text-Austauschen per `setInterval` (kein DOM-Rebuild, keine
CSS-Animation), das Übersichts-Modal wird nur bei Tap gerendert.

## Tests

```bash
docker run --rm -v "/pfad/zum/stack/walltablet:/app" mein-php-web \
  php /app/tests/run.php
```

Deckt ab: Ablehnung unbekannter Button-IDs, dass der Client keine rohe
`entity_id`/Domain/Service einschleusen kann, Doppel-Tap-Schutz,
Normalisierung von `unknown`/`unavailable`, ETag-Stabilität (für 304), und
dass `backgrounds.php` nur opake IDs statt Dateipfaden liefert (inkl.
Path-Traversal-Versuch).

PHP-Syntaxcheck aller Dateien:

```bash
docker run --rm -v "/pfad/zum/stack/walltablet:/app" mein-php-web \
  bash -c 'find /app -name "*.php" -exec php -l {} \;' | grep -v "No syntax errors"
```

## Update / Rollback

**Rollback (Code):** Alle Dateien liegen unter `walltablet/` im normalen
Dateisystem — vor größeren Änderungen ein Backup des Ordners reicht
(`cp -r walltablet walltablet.bak-$(date +%Y%m%d)`), da bislang kein Git
verwendet wird.

**Rollback (Container):** Vorherigen Zustand wiederherstellen, indem der
Dockerfile-Patch rückgängig gemacht und neu gebaut wird (`git diff`/manuelles
Zurücksetzen der drei hinzugefügten Blöcke in `Dockerfile`), dann Schritt 3
der Installation wiederholen — die App unter `/walltablet` verschwindet,
`access.php` bleibt unverändert erreichbar.

**Update der App:** Dateien unter `walltablet/public`, `walltablet/src`
ändern, Browser auf dem Tablet neu laden (`Fully Kiosk` → Reload). Kein
Container-Rebuild nötig, außer bei PHP-Extension- oder Apache-Config-
Änderungen.

## Helios-Standalone-Integration

Siehe `vendor/helios-src/NOTICE.md` und `THIRD_PARTY_NOTICES.md` für
Herkunft, Lizenz (GPL-3.0-or-later) und die genaue Abgrenzung zwischen
übernommenem Upstream-Code und lokal geschriebenem Code.

Engine neu bauen (z.B. nach einem Update von `vendor/helios-src/`):

```bash
cd "/pfad/zum/stack/walltablet/build-helios"
npm install   # einmalig
npm run build # schreibt public/helios/engine.js neu
```

Zwei Profile, umgeschaltet über `config.php` → `helios.profile_default`
(`lite` | `full`):

- **helios-lite** (Default für das SM-T585): keine automatische
  Kamerarotation, reduzierte Gebäudeanzahl (20), Schatten aus,
  Aktualisierungsfrequenz 1×/h.
- **helios-full**: näher am Original (Rotation an, 50 Gebäude, Schatten an,
  4×/h).

## Bekannte Einschränkungen

- `input_select.walltablet_background` ist in `config.php` als Zuordnung
  vorgesehen, aber **noch nicht** mit `backgrounds.php` verdrahtet — aktuell
  unterstützt die Diashow `sequential` und `random`, aber noch keine gezielte
  Einzelbild-Auswahl aus Home Assistant heraus (das erfordert einen
  Dateiname-zu-ID-Abgleich, den es noch nicht gibt). `sequential`/`random`
  sind vollständig funktionsfähig.
- Der transparente/halbtransparente Helios-über-Foto-Modus ist als CSS-Flag
  (`body[data-helios-photo-blend]`) vorbereitet, aber standardmäßig aus —
  noch nicht am Zieltablet auf Performance getestet.
- Die eigene Helios-HUD (`public/helios/hud.js`) zeigt nur PV-/Netzleistung
  als einfache Chips, keine interaktive Timeline und keine Chip-Leitlinien
  wie im Original (bewusste helios-lite-Vereinfachung, siehe
  `THIRD_PARTY_NOTICES.md`).
- Home-Assistant-Objekte aus Phase 3 sind noch nicht angelegt.

## Lizenz

GPL-3.0 (siehe [LICENSE](LICENSE)). Das Projekt enthält die Helios-Engine unverändert unter GPL-3.0, Details in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Unabhängiges Hobbyprojekt, nicht mit Home Assistant, Ubiquiti, Samsung oder Fully Kiosk verbunden.
