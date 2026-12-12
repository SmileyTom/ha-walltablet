<?php
declare(strict_types=1);

/**
 * Walltablet – Beispiel-Konfiguration.
 *
 * Diese Datei enthält KEINE Secrets. Sie wird nach config.php kopiert und
 * dort bei Bedarf angepasst; config.php ist in .gitignore und wird nie
 * versioniert.
 *
 * HA_BASE_URL und HA_TOKEN werden NICHT hier eingetragen, sondern
 * ausschließlich über Umgebungsvariablen (Docker --env-file / --env)
 * bereitgestellt. Siehe README.md, Abschnitt "Installation".
 */

return [
    // Zeitlimits für Requests an Home Assistant (Sekunden).
    'ha_connect_timeout' => 2.0,
    'ha_request_timeout' => 4.0,

    // Zeitlimits für Requests an die UniFi Protect Integrations-API (nur
    // relevant, falls camera_motion.cameras.*.ptz genutzt wird) — separater
    // lokaler Dienst, eigener API-Key, siehe .env PROTECT_API_KEY/PROTECT_BASE_URL.
    'protect_connect_timeout' => 2.0,
    'protect_request_timeout' => 4.0,

    // Serverseitiger Cache für state.php, damit mehrere Tablet-Anfragen
    // Home Assistant nicht unnötig belasten.
    'state_cache_ttl' => 3,

    // Wie lange der letzte erfolgreiche Zustand bei HA-Ausfall als
    // "stale" weiterverwendet wird, bevor Felder auf "unavailable" fallen.
    'stale_state_max_age' => 300,

    // Wie lange das Overlay-Buttons-Menü nach der letzten Interaktion
    // (Menü- oder Button-Tap) sichtbar bleibt, bevor es sich automatisch
    // wieder einklappt.
    'menu_auto_hide_seconds' => 60,

    // Feste Zuordnung logischer Button-IDs auf Home-Assistant-Entitäten.
    // Der Browser kennt NUR diese IDs, niemals rohe entity_ids/Domains/Services.
    // 'category' muss einem Schlüssel aus 'button_categories' (unten) entsprechen
    // — steuert Gruppierung + Überschrift im Overlay-Menü.
    'buttons' => [
        'central_off_dg' => [
            'label'    => 'Zentral-Aus DG',
            'kind'     => 'automation_trigger',
            'entity'   => 'automation.alles_aus',
            'confirm'  => true,
            'category' => 'dachgeschoss',
        ],
        'stair_light' => [
            'label'    => 'Treppenhauslicht',
            'kind'     => 'light_toggle',
            'entity'   => 'light.wled_treppe',
            'confirm'  => false,
            'category' => 'dachgeschoss',
        ],
        'dauerlicht_dg' => [
            'label'    => 'Dauerlicht Treppenhaus/Flur DG',
            'kind'     => 'input_boolean_toggle',
            'entity'   => 'input_boolean.dauerlicht_treppenhaus_und_flur_dg',
            'confirm'  => false,
            'category' => 'dachgeschoss',
        ],
        'musik_dg_aus' => [
            'label'    => 'Musik DG aus',
            'kind'     => 'input_boolean_toggle',
            'entity'   => 'input_boolean.musik_im_dachgeschoss_ausschalten',
            'confirm'  => false,
            'category' => 'dachgeschoss',
        ],
    ],

    // Anzeigereihenfolge + Beschriftung der Button-Kategorien. Reihenfolge
    // hier = Reihenfolge der Gruppen im Overlay-Menü.
    'button_categories' => [
        'aussen'       => 'Außen',
        'erdgeschoss'  => 'Erdgeschoss',
        'dachgeschoss' => 'Dachgeschoss',
    ],

    // Sensor-Entitäten für die Kompaktanzeige.
    'sensors' => [
        'outside_temperature' => [
            'entity' => 'sensor.garten_temperatur',
            'unit'   => '°C',
        ],
        'power' => [
            'entity' => 'sensor.energy_grid_netzverbrauch_leistung_einspeisung_net_power',
            'unit'   => 'W',
        ],
    ],

    // Home-Assistant-Helper, über die der Client seinen Anzeigezustand liest.
    'control_entities' => [
        'mode'             => 'input_select.walltablet_mode',
        'message_title'    => 'input_text.walltablet_message_title',
        'message_text'     => 'input_text.walltablet_message',
        'message_color'    => 'input_text.walltablet_message_color',
        'message_icon'     => 'input_text.walltablet_message_icon',
        'message_until'    => 'input_datetime.walltablet_message_until',
        'revision'         => 'input_number.walltablet_revision',
        'buttons_visible'  => 'input_boolean.walltablet_buttons_visible',
        // Drei unabhängige, optionale Hinweistexte — jeweils sichtbar,
        // sobald der Helper nicht leer ist, unabhängig vom "message"-Modus.
        // Position: top = Chip-Zeile oben, bottom = Zeile über dem
        // Aufnahmedatum, center = groß mittig über dem Bild.
        'note_top'         => 'input_text.walltablet_note_top',
        'note_bottom'      => 'input_text.walltablet_note_bottom',
        'note_center'      => 'input_text.walltablet_note_center',
        // Optional: Link-Teil fürs Kamera-Archiv zur mittleren Notiz
        // (date=…&t=…&cams=…). Gesetzt und Notiz sichtbar → die Notiz ist
        // antippbar und öffnet das Archiv genau dort (archive.url nötig).
        'note_center_link' => 'input_text.walltablet_note_center_link',
        // Optional: wie die Diashow den Rand füllt, wenn ein Foto das Tablet
        // nicht ausfüllt. input_select mit den Optionen unscharf / schwarz /
        // durchschnittsfarbe. Nur eintragen, wenn der Helper existiert (siehe
        // Hinweis unten); ohne ihn gilt slideshow.image_background.
        // 'image_background' => 'input_select.walltablet_bildrand',
        // 'background_mode' bewusst noch nicht verdrahtet — siehe README
        // "Bekannte Einschränkungen". Referenzieren, bevor der Helper
        // existiert, würde jeden state.php-Request faelschlich als stale
        // markieren (State.php behandelt jede fehlende Entity als Ausfall).
    ],

    // Diashow.
    'slideshow' => [
        'source_dir'        => '/var/www/walltablet-photos',
        'cache_dir'         => __DIR__ . '/../cache/backgrounds',
        'max_width'         => 1920,
        'max_height'        => 1200,
        // Rand bei Fotos, die das Tablet nicht ausfüllen: 'blur' (das Foto
        // selbst, unscharf — Standard), 'average' (Durchschnittsfarbe des
        // Fotos) oder 'black' (schwarz). Der Rand wird auf dem Server in ein max_width×max_height
        // großes Bild eingerechnet — beide Werte sollten daher der Auflösung
        // des Tablets entsprechen. Gilt nur, solange
        // control_entities.image_background nichts anderes sagt.
        'image_background'  => 'blur',
        // Optionaler vorhandener HA-Helper zur Steuerung des Bildwechsel-
        // Intervalls (Sekunden) — wird nur gelesen, nie verändert. Leer
        // lassen ('') um ausschließlich default_interval zu verwenden.
        'interval_entity'   => 'input_number.bildershow_geschwindigkeit_wechsel',
        // Fallback, falls interval_entity leer/nicht erreichbar/unknown ist.
        'default_interval'  => 45,
        'allowed_image_ext' => ['jpg', 'jpeg', 'png', 'webp'],
        'allowed_video_ext' => ['mp4'],
    ],

    // Bewegungserkennung: bei Bewegung auf einer der konfigurierten Kameras
    // ersetzt ein Schnappschuss (kein echter Live-Stream — siehe README)
    // den Diashow-Hintergrund; bei mehreren gleichzeitigen Bewegungen ein
    // Raster aller aktiven Kameras. Nur aktiv wenn buttons_visible an ist
    // und mode dashboard/slideshow ist. Kameras/Bewegungssensoren müssen
    // bereits in HA existieren (z.B. UniFi Protect) — werden nur gelesen.
    'camera_motion' => [
        // Wie oft der Client pro aktiver Kamera ein neues Standbild nachlädt.
        'snapshot_interval_seconds' => 2,
        // Wie lange die Kameraansicht nach dem letzten "an" eines Trigger-
        // Sensors noch weiter gezeigt wird, bevor zurück zur Diashow
        // gewechselt wird (kurze Sensor-Pulse würden das Bild sonst kaum
        // sichtbar aufblitzen lassen).
        'motion_hold_seconds' => 10,
        // Serverseitige Verkleinerung (GD) — sinnvoll deutlich unter der
        // nativen Kamera-Auflösung halten, siehe README "Bekannte Einschränkungen".
        'max_width' => 960,
        'max_height' => 540,
        // Standbilder der NVR-Kameras (nvr_channel, siehe unten) liefert der
        // cameras-archive-Dienst aus dem Live-Unterstream.
        'nvr_snapshot_url' => 'http://cameras-archive:3000/snapshot',
        // Gruppen-Buttons vor den Kamera-Buttons: zeigen genau diese Kameras
        // (höchstens 6, so viele passt das Raster). label darf ein reines
        // Icon sein, title ist dann der Name für Tooltip/Screenreader.
        // "✕" (alle aus, zurück zur Diashow) steht vor den Gruppen-Buttons,
        // sobald mehr als eine Kamera gezeigt wird.
        'camera_groups' => [
            // 'aussen' => ['label' => '🏡', 'title' => 'Außen', 'cameras' => ['eingang', 'parkplatz']],
        ],
        'cameras' => [
            // NVR-Kamera ohne HA-Entität: nur über den Kamera-Button oben
            // einblendbar (keine trigger_entities = keine Bewegungsauslösung).
            // 'parkplatz' => ['label' => 'Parkplatz', 'icon' => '🅿️', 'nvr_channel' => 0],
            'eingang' => [
                'label'         => 'Eingang',
                // Optional: Icon für den Kamera-Button (sonst steht dort das
                // label; das label bleibt Tooltip und Kachel-Beschriftung).
                'icon'          => '🚪',
                // Optional für Hochkant-Kameras: bei 3 oder 5 Kacheln bekommt
                // sie zwei Felder übereinander (sonst eine normale Kachel).
                // 'tall'       => true,
                'camera_entity' => 'camera.eingang_high_resolution_channel',
                // Jeder dieser Sensoren "an" zeigt die Kamera — bei UniFi
                // Protect triggert z.B. ein Auto oft nur "Fahrzeug erkannt",
                // nicht den generischen Bewegungssensor. Kameras ohne eigene
                // Objekt-/Personen-/Fahrzeug-Sensoren in HA listen hier nur
                // den einen vorhandenen Bewegungssensor.
                'trigger_entities' => [
                    'binary_sensor.eingang_bewegung',
                    'binary_sensor.eingang_person_erkannt',
                ],
                // Optional: nur für PTZ-fähige Kameras. protect_camera_id ist die
                // interne UniFi-Protect-ID (nicht die HA entity_id) — z.B. per
                // GET /proxy/protect/integration/v1/cameras mit dem API-Key aus
                // .env herausfinden. presets sind die in der Protect-App
                // konfigurierten Preset-Slots (Zahl => Name) — ACHTUNG: die App
                // zeigt Presets 1-indiziert an (1, 2, 3...), die API zählt Slots
                // aber ab 0. "Preset 1" in der App ist hier also Slot 0.
                // 'ptz' => [
                //     'protect_camera_id' => '...',
                //     'presets' => [0 => 'Straße', 1 => 'Garageneinfahrt'],
                // ],
            ],
        ],
    ],

    // Kamera-Archiv als eigene Ebene (Button "Archiv" unten neben den
    // Kamera-Buttons). Lädt die Kamera-App im Tablet-Modus (?tablet: nur
    // Archiv, eine Kamera gleichzeitig) erst beim Öffnen und entlädt sie beim
    // Schließen wieder. Die Kamera-App muss das Einbetten erlauben
    // (frame-ancestors in cameras/deployment/apache-cameras.conf).
    // Leer lassen/entfernen = kein Archiv-Button.
    'archive' => [
        'url' => 'https://kameras.example.lan:8443/cameras/?tablet#archiv',
        // Schließt sich nach so vielen Minuten von selbst (Berührungen im
        // Archiv selbst sieht das Walltablet nicht).
        'auto_close_minutes' => 15,
    ],

    // Kalender-Chip (Termine): liest ausschließlich, ändert nie etwas in
    // den Kalendern. Läuft über einen eigenen Endpoint (api/calendar.php)
    // mit eigenem, langsamem Cache-Intervall — bewusst getrennt vom 4s-
    // Hauptpoll (state.php), weil eine Kalender-Zeitraumabfrage teurer als
    // ein einfacher Entity-State-Read ist und Termine sich nicht minütlich
    // ändern.
    'calendars' => [
        // "heute + die nächsten 2 Tage" = 3-Tage-Fenster insgesamt.
        'window_days'           => 2,
        // Leer lassen (''), um helios.timezone zu übernehmen.
        'timezone'              => 'Europe/Berlin',
        // Wie lange calendar.php sein Ergebnis serverseitig cached (Sekunden).
        'cache_ttl'             => 900,
        // Wie lange ein Termin im Chip steht, bevor zum nächsten gewechselt
        // wird (Sekunden).
        'chip_rotation_seconds' => 5,
        // Harte Kürzung (mit "…") pro Zeile im Chip, damit lange Titel nicht
        // umbrechen/den Chip aufblähen.
        'chip_max_chars'        => 42,
        // Jede Quelle ist ein eigener HA-Kalender-Entity — beliebig
        // erweiterbar, ohne app.js/CalendarDataMapper anzufassen.
        'sources' => [
            // Lokaler HA-Kalender, ausschließlich Müllabfuhrtermine — der Ort
            // wird hier bewusst NIE angezeigt (show_location=false), egal ob
            // der Kalendereintrag selbst einen Ort trägt.
            'muell' => [
                'entity'        => 'calendar.muellabfuhr',
                'label'         => 'Müllabfuhr',
                'icon'          => '🗑️',
                'show_location' => false,
                // Fallback-Farbe, falls ein Termin auf keine der Kategorien
                // unten passt (z.B. neuer/unbekannter Tonnentyp).
                'accent_color'  => '#6b7280',
                // Ordnet Termine anhand eines Stichworts im Titel (case-
                // insensitive, Teilstring-Match, mehrere Varianten pro
                // Kategorie möglich — kommunale Abfallkalender heißen
                // unterschiedlich: Biomüll/Bioabfall/Biotonne, Restmüll/
                // Restabfall, Wertstoff/Gelbe Tonne/Gelber Sack, Papier/
                // Altpapier) einer Farbe zu. An den tatsächlichen Wortlaut
                // deines Kalenders anpassen, falls die Titel anders lauten.
                'categories' => [
                    'restmuell' => ['keywords' => ['restmüll', 'restabfall'], 'color' => '#3b3f42'], // Anthrazit
                    'wertstoff' => ['keywords' => ['wertstoff', 'gelbe tonne', 'gelber sack'], 'color' => '#f5c518'], // Gelb
                    'biomuell'  => ['keywords' => ['biomüll', 'bioabfall', 'biotonne'], 'color' => '#1b5e20'], // Dunkelgrün
                    'papier'    => ['keywords' => ['papier', 'altpapier'], 'color' => '#1565c0'], // Blau
                ],
            ],
            // Remote-Kalender (z.B. Google) für alle anderen Termine.
            'termine' => [
                'entity'        => 'calendar.familie',
                'label'         => 'Termine',
                'icon'          => '📅',
                'show_location' => true,
                'accent_color'  => '#a855f7', // Lila
            ],
        ],
    ],

    // Helios-Standalone.
    // ACHTUNG: home_latitude/home_longitude bestimmen den in der 2.5D-Szene
    // dargestellten Standort. In config.php (nicht versioniert) auf die
    // echten Koordinaten setzen — hier bewusst Platzhalterwerte, damit die
    // echte Adresse nicht in der versionierten Beispieldatei landet.
    'helios' => [
        'home_latitude'    => 0.0,
        'home_longitude'   => 0.0,
        'profile_default'  => 'lite', // 'lite' | 'full' — helios-lite ist Default fürs Galaxy Tab A (1.8GB RAM)
        'history_cache_ttl' => 60,
        'timezone'         => 'Europe/Berlin',
        'entities' => [
            'solar_power'       => 'sensor.steckdose_einspeisung_pv_power',
            'grid_import_power' => 'sensor.netzverbrauch',
            'grid_export_power' => 'sensor.leistung_einspeisung',
        ],
    ],
];
