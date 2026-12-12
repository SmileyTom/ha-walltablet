<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Assembles the compact JSON payload state.php returns: sensors, button
 * states, message state and revision — normalized so unknown/unavailable
 * HA states never leak raw into the client, and falls back to the last
 * known-good snapshot (marked `stale: true`) when Home Assistant is
 * temporarily unreachable.
 */
final class StateBuilder
{
    private Config $config;
    private ActionRegistry $actions;
    private string $lastGoodPath;
    private int $staleMaxAgeSeconds;

    public function __construct(Config $config, ActionRegistry $actions, string $cacheDir)
    {
        $this->config = $config;
        $this->actions = $actions;
        if (!is_dir($cacheDir)) {
            mkdir($cacheDir, 0775, true);
        }
        $this->lastGoodPath = $cacheDir . '/last_good_state.json';
        $this->staleMaxAgeSeconds = (int) $config->get('stale_state_max_age', 300);
    }

    /** @return array<string,mixed> */
    public function build(HomeAssistantClient $client): array
    {
        $sensors = $this->config->getArray('sensors');
        $control = $this->config->getArray('control_entities');
        $buttons = $this->actions->listButtons();
        $cameraMotion = $this->config->getArray('camera_motion');
        $cameras = is_array($cameraMotion['cameras'] ?? null) ? $cameraMotion['cameras'] : [];

        $entityIds = [];
        foreach ($sensors as $sensor) {
            $entityIds[] = $sensor['entity'];
        }
        foreach ($control as $entityId) {
            $entityIds[] = $entityId;
        }
        foreach ($buttons as $button) {
            $entity = $this->actions->getButtonEntity($button['id']);
            if ($entity !== null) {
                $entityIds[] = $entity;
            }
        }
        foreach ($cameras as $camera) {
            foreach ($camera['trigger_entities'] ?? [] as $entityId) {
                $entityIds[] = $entityId;
            }
        }

        $states = $client->getStates($entityIds);
        $anyFailure = in_array(null, $states, true);

        $payload = [
            'revision' => $this->readNumber($states[$control['revision'] ?? ''] ?? null, 0),
            'mode' => $this->readState($states[$control['mode'] ?? ''] ?? null, 'dashboard'),
            'entities' => [
                'outside_temperature' => $this->buildSensor($states, $sensors['outside_temperature'] ?? null),
                'power_grid'     => $this->buildSensor($states, $sensors['power_grid']      ?? null),
                'power_solar'    => $this->buildSensor($states, $sensors['power_solar']     ?? null),
                'wind_speed'     => $this->buildSensor($states, $sensors['wind_speed']      ?? null),
                'wind_direction' => $this->buildSensor($states, $sensors['wind_direction']  ?? null),
                'water_today'    => $this->buildSensor($states, $sensors['water_today']     ?? null),
            ],
            'buttons' => $this->buildButtons($states, $buttons),
            'button_categories' => $this->config->getArray('button_categories'),
            'message' => $this->buildMessage($states, $control),
            'notes' => [
                'top' => $this->readState($states[$control['note_top'] ?? ''] ?? null, ''),
                'bottom' => $this->readState($states[$control['note_bottom'] ?? ''] ?? null, ''),
                'center' => $this->readState($states[$control['note_center'] ?? ''] ?? null, ''),
                'center_link' => $this->archiveLinkFragment(
                    (string) $this->readState($states[$control['note_center_link'] ?? ''] ?? null, '')
                ),
            ],
            'image_background' => $this->imageBackground($states, $control),
            'buttons_visible' => $this->readBool($states[$control['buttons_visible'] ?? ''] ?? null, true),
            'menu_auto_hide_seconds' => (int) $this->config->get('menu_auto_hide_seconds', 60),
            'cameras' => $this->buildCameras($states, $cameras),
            'camera_groups' => $this->buildCameraGroups($cameraMotion, $cameras),
            'camera_snapshot_interval_seconds' => (int) ($cameraMotion['snapshot_interval_seconds'] ?? 2),
            'camera_motion_hold_seconds' => (int) ($cameraMotion['motion_hold_seconds'] ?? 10),
            'archive' => $this->buildArchive(),
            'server_time' => (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format(DATE_ATOM),
            'stale' => false,
        ];

        if ($anyFailure) {
            $payload = $this->mergeWithLastGood($payload, $states);
        } else {
            $this->writeLastGood($payload);
        }

        return $payload;
    }

    /**
     * How the slideshow fills the area a photo leaves free: from the optional
     * HA helper control_entities.image_background, else (not configured,
     * unknown, unreadable) slideshow.image_background from config.php, which
     * is blur unless set otherwise.
     *
     * @param array<string, array{state:string,attributes:array<string,mixed>}|null> $states
     * @param array<string,string> $control
     */
    private function imageBackground(array $states, array $control): string
    {
        $fallback = BackgroundRepository::normalizeFillMode(
            (string) ($this->config->getArray('slideshow')['image_background'] ?? ''),
            BackgroundRepository::FILL_BLUR
        );
        $entity = $control['image_background'] ?? '';
        if ($entity === '') {
            return $fallback;
        }
        return BackgroundRepository::normalizeFillMode(
            (string) $this->readState($states[$entity] ?? null, ''),
            $fallback
        );
    }

    /**
     * Everything except server_time — ETag must stay stable across polls
     * where nothing actually changed, and server_time always changes.
     *
     * @param array<string,mixed> $payload
     */
    public function computeEtag(array $payload): string
    {
        unset($payload['server_time']);
        return 'W/"' . md5((string) json_encode($payload)) . '"';
    }

    /** @param array<string, array{state:string,attributes:array<string,mixed>}|null> $states */
    private function buildSensor(array $states, ?array $sensorConfig): array
    {
        if ($sensorConfig === null) {
            return ['state' => null, 'unit' => null, 'available' => false];
        }
        $entry = $states[$sensorConfig['entity']] ?? null;
        if ($entry === null || in_array($entry['state'], ['unknown', 'unavailable'], true)) {
            return ['state' => null, 'unit' => $sensorConfig['unit'] ?? null, 'available' => false];
        }
        $state = $entry['state'];
        $multiplier = $sensorConfig['multiplier'] ?? null;
        if ($multiplier !== null && is_numeric($state)) {
            $state = (string) ((float) $state * (float) $multiplier);
        }
        return [
            'state' => $state,
            'unit' => $sensorConfig['unit'] ?? ($entry['attributes']['unit_of_measurement'] ?? null),
            'available' => true,
        ];
    }

    /**
     * @param array<string, array{state:string,attributes:array<string,mixed>}|null> $states
     * @param array<int,array{id:string,label:string,confirm:bool,kind:string,category:string}> $buttons
     * @return array<int,array<string,mixed>>
     */
    private function buildButtons(array $states, array $buttons): array
    {
        $out = [];
        foreach ($buttons as $button) {
            $entity = $this->actions->getButtonEntity($button['id']);
            $entry = $entity !== null ? ($states[$entity] ?? null) : null;
            $available = $entry !== null && !in_array($entry['state'], ['unknown', 'unavailable'], true);

            $out[] = [
                'id' => $button['id'],
                'label' => $button['label'],
                // Momentary actions (automation trigger) have no meaningful on/off state.
                'state' => $available ? $entry['state'] : null,
                'available' => $available || $entity === null ? $available : false,
                'confirm' => $button['confirm'],
                'kind' => $button['kind'],
                'category' => $button['category'],
            ];
        }
        return $out;
    }

    /**
     * @param array<string, array{state:string,attributes:array<string,mixed>}|null> $states
     * @param array<string,array<string,mixed>> $cameras
     * @return array<int,array{id:string,label:string,icon:string,motion:bool,tall:bool,presets:array<int,array{slot:int,label:string}>}>
     */
    private function buildCameras(array $states, array $cameras): array
    {
        $out = [];
        foreach ($cameras as $id => $camera) {
            $motion = false;
            // Any one of a camera's trigger sensors being "on" counts —
            // UniFi Protect doesn't reliably fire the generic motion sensor
            // for every event (e.g. a car may only trigger "Fahrzeug
            // erkannt"), so a single sensor is not enough. Missing/
            // unavailable/unknown entries are simply not "on", not an error:
            // falling back to the slideshow beats getting stuck showing a
            // camera view because one of its sensors went offline.
            foreach ($camera['trigger_entities'] ?? [] as $entityId) {
                $entry = $states[$entityId] ?? null;
                if ($entry !== null && $entry['state'] === 'on') {
                    $motion = true;
                    break;
                }
            }
            $presets = [];
            foreach ($camera['ptz']['presets'] ?? [] as $slot => $label) {
                $presets[] = ['slot' => (int) $slot, 'label' => (string) $label];
            }

            $out[] = [
                'id' => $id,
                'label' => (string) ($camera['label'] ?? $id),
                // shown on the camera button instead of the label, if set
                'icon' => (string) ($camera['icon'] ?? ''),
                'motion' => $motion,
                // portrait camera: takes two tiles stacked where the grid has room
                'tall' => (bool) ($camera['tall'] ?? false),
                'presets' => $presets,
            ];
        }
        return $out;
    }

    /**
     * Group buttons for the camera row: each shows exactly its cameras.
     * Unknown camera ids are dropped, and a group never lists more cameras
     * than the tablet's grid shows at once (6).
     *
     * @param array<string,mixed> $cameraMotion
     * @param array<string,array<string,mixed>> $cameras
     * @return array<int,array{id:string,label:string,title:string,cameras:array<int,string>}>
     */
    private function buildCameraGroups(array $cameraMotion, array $cameras): array
    {
        $groups = is_array($cameraMotion['camera_groups'] ?? null) ? $cameraMotion['camera_groups'] : [];
        $out = [];
        foreach ($groups as $id => $group) {
            if (!is_array($group)) {
                continue;
            }
            $ids = [];
            foreach ($group['cameras'] ?? [] as $cameraId) {
                if (is_string($cameraId) && isset($cameras[$cameraId]) && !in_array($cameraId, $ids, true)) {
                    $ids[] = $cameraId;
                }
            }
            if ($ids === []) {
                continue;
            }
            $out[] = [
                'id' => (string) $id,
                'label' => (string) ($group['label'] ?? $id),
                // spoken/tooltip name for an icon-only label
                'title' => (string) ($group['title'] ?? ''),
                'cameras' => array_slice($ids, 0, 6),
            ];
        }
        return $out;
    }

    /**
     * The archive link part of the center note (e.g.
     * "date=2026-11-29&t=1795944380&cams=unifi:einfahrt,nvr:0"). Only the
     * characters such a link uses get through, and it must name a date;
     * anything else is dropped rather than passed on to the page.
     */
    private function archiveLinkFragment(string $value): string
    {
        $value = trim($value);
        return preg_match('/^[A-Za-z0-9=&:,._-]{1,250}$/', $value) === 1
            && preg_match('/(^|&)date=\d{4}-\d{2}-\d{2}(&|$)/', $value) === 1
            ? $value
            : '';
    }

    /**
     * Camera archive layer (an iframe of the cameras app). Only an absolute
     * http(s) URL from config.php is passed on, never anything client-made.
     *
     * @return array{url:string,auto_close_seconds:int}|null
     */
    private function buildArchive(): ?array
    {
        $archive = $this->config->getArray('archive');
        $url = (string) ($archive['url'] ?? '');
        if ($url === '' || !preg_match('#^https?://#i', $url)) {
            return null;
        }
        return [
            'url' => $url,
            'auto_close_seconds' => max(60, (int) ($archive['auto_close_minutes'] ?? 15) * 60),
        ];
    }

    /** @param array<string, array{state:string,attributes:array<string,mixed>}|null> $states */
    private function buildMessage(array $states, array $control): array
    {
        $mode = $this->readState($states[$control['mode'] ?? ''] ?? null, 'dashboard');
        $text = $this->readState($states[$control['message_text'] ?? ''] ?? null, '');
        $until = $this->readState($states[$control['message_until'] ?? ''] ?? null, null);

        return [
            'active' => $mode === 'message' && $text !== '',
            'title' => $this->readState($states[$control['message_title'] ?? ''] ?? null, ''),
            'text' => $text,
            'color' => $this->readState($states[$control['message_color'] ?? ''] ?? null, ''),
            'icon' => $this->readState($states[$control['message_icon'] ?? ''] ?? null, ''),
            'until' => $until !== '' ? $until : null,
        ];
    }

    private function readState(?array $entry, mixed $default): mixed
    {
        if ($entry === null || in_array($entry['state'], ['unknown', 'unavailable'], true)) {
            return $default;
        }
        return $entry['state'];
    }

    private function readNumber(?array $entry, float|int $default): float|int
    {
        $value = $this->readState($entry, null);
        return is_numeric($value) ? $value + 0 : $default;
    }

    private function readBool(?array $entry, bool $default): bool
    {
        $value = $this->readState($entry, null);
        if ($value === null) {
            return $default;
        }
        return $value === 'on' || $value === 'true' || $value === '1';
    }

    /**
     * @param array<string,mixed> $freshPayload
     * @param array<string, array{state:string,attributes:array<string,mixed>}|null> $states
     * @return array<string,mixed>
     */
    private function mergeWithLastGood(array $freshPayload, array $states): array
    {
        $lastGood = $this->readLastGood();
        if ($lastGood === null) {
            // No fallback available yet — report what we honestly have, marked stale
            // because at least one entity fetch failed this round.
            $freshPayload['stale'] = true;
            return $freshPayload;
        }

        // Home Assistant is treated as fully unreachable this round (state.php only
        // calls it as one batch): serve the last good snapshot verbatim rather than
        // a partial mix, but stamp current server_time and stale=true so the client
        // can show its "offline" indicator without discarding known-good values.
        $lastGood['server_time'] = $freshPayload['server_time'];
        $lastGood['stale'] = true;
        return $lastGood;
    }

    /** @return array<string,mixed>|null */
    private function readLastGood(): ?array
    {
        if (!is_file($this->lastGoodPath)) {
            return null;
        }
        $age = time() - (int) filemtime($this->lastGoodPath);
        if ($age > $this->staleMaxAgeSeconds) {
            return null;
        }
        $raw = file_get_contents($this->lastGoodPath);
        if ($raw === false) {
            return null;
        }
        $decoded = json_decode($raw, true);
        return is_array($decoded) ? $decoded : null;
    }

    /** @param array<string,mixed> $payload */
    private function writeLastGood(array $payload): void
    {
        $tmp = $this->lastGoodPath . '.tmp';
        if (file_put_contents($tmp, (string) json_encode($payload)) !== false) {
            rename($tmp, $this->lastGoodPath);
        }
    }
}
