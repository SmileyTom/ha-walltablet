<?php
declare(strict_types=1);

/**
 * Lightweight assertion-based test runner — no PHPUnit/Composer, matching
 * this project's "no heavy dependencies" constraint. Run via:
 *   docker run --rm -v ".../walltablet:/app" mein-php-web php /app/tests/run.php
 *
 * Where a class only exposes the behavior under test through a private
 * method (by design — these are internal normalization helpers, not part
 * of the public API), tests reach it via Reflection rather than widening
 * the class's public surface just for testability.
 */

require_once __DIR__ . '/../src/Config.php';
require_once __DIR__ . '/../src/HomeAssistantClient.php';
require_once __DIR__ . '/../src/ActionRegistry.php';
require_once __DIR__ . '/../src/StateBuilder.php';
require_once __DIR__ . '/../src/BackgroundRepository.php';
require_once __DIR__ . '/../src/CameraGateway.php';
require_once __DIR__ . '/../src/UnifiProtectClient.php';
require_once __DIR__ . '/../src/CalendarDataMapper.php';

use Walltablet\ActionRegistry;
use Walltablet\BackgroundRepository;
use Walltablet\CalendarDataMapper;
use Walltablet\CameraGateway;
use Walltablet\HomeAssistantClient;
use Walltablet\Config;
use Walltablet\StateBuilder;
use Walltablet\UnifiProtectClient;

$failures = [];
$passed = 0;

function check(string $name, bool $condition, array &$failures, int &$passed): void
{
    if ($condition) {
        $passed++;
        echo "  ok  - $name\n";
    } else {
        $failures[] = $name;
        echo "FAIL  - $name\n";
    }
}

function makeTempConfig(array $overrides = []): Config
{
    $base = require __DIR__ . '/../config/config.example.php';
    $data = array_replace_recursive($base, $overrides);

    $tmp = tempnam(sys_get_temp_dir(), 'wt_cfg_') . '.php';
    file_put_contents($tmp, '<?php return ' . var_export($data, true) . ';');
    $config = new Config($tmp);
    unlink($tmp);
    return $config;
}

function callPrivate(object $obj, string $method, array $args = []): mixed
{
    $ref = new ReflectionMethod($obj, $method);
    $ref->setAccessible(true);
    return $ref->invokeArgs($obj, $args);
}

putenv('HA_BASE_URL=http://127.0.0.1:1'); // unroutable — no test here should actually reach it
putenv('HA_TOKEN=test-token');

echo "== ActionRegistry: unknown button IDs are rejected ==\n";
{
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig();
    $actions = new ActionRegistry($config, $lockDir);

    check('known button accepted', $actions->isKnownButton('stair_light'), $failures, $passed);
    check('unknown button id rejected', !$actions->isKnownButton('does_not_exist'), $failures, $passed);
    check(
        'raw entity_id cannot be used as a button_id (no client-controlled entity/domain/service)',
        !$actions->isKnownButton('light.wled_treppe') && !$actions->isKnownButton('automation.trigger'),
        $failures,
        $passed
    );
    check(
        'unknown button has no resolvable entity',
        $actions->getButtonEntity('does_not_exist') === null,
        $failures,
        $passed
    );
}

echo "\n== ActionRegistry: double-tap / debounce guard ==\n";
{
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig();
    $actions = new ActionRegistry($config, $lockDir, 1.5);

    $first = callPrivate($actions, 'checkAndMarkDebounce', ['stair_light']);
    $second = callPrivate($actions, 'checkAndMarkDebounce', ['stair_light']);
    $otherButton = callPrivate($actions, 'checkAndMarkDebounce', ['central_off_dg']);

    check('first tap passes the debounce guard', $first['ok'] === true, $failures, $passed);
    check('immediate repeat tap on the same button is rejected', $second['ok'] === false && ($second['error'] ?? '') === 'too_fast', $failures, $passed);
    check('a different button is unaffected by the first button\'s debounce', $otherButton['ok'] === true, $failures, $passed);
}

echo "\n== ActionRegistry: kind/entity domain mismatch is caught before any HA call ==\n";
{
    // Regression test for a real bug: config.php had a switch.* entity
    // declared with kind 'input_boolean_toggle'. HA's REST API accepted
    // the resulting input_boolean.toggle call with HTTP 200 (silent no-op —
    // it just matched no entity), so the button looked "successful" while
    // doing nothing. This must be caught locally, before any HA call.
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig([
        'buttons' => [
            'mismatched' => [
                'label' => 'Mismatched',
                'kind' => 'input_boolean_toggle',
                'entity' => 'switch.not_an_input_boolean',
                'confirm' => false,
            ],
            'correct' => [
                'label' => 'Correct',
                'kind' => 'switch_toggle',
                'entity' => 'switch.some_real_switch',
                'confirm' => false,
            ],
        ],
    ]);
    $actions = new ActionRegistry($config, $lockDir);
    // Unroutable HA_BASE_URL (set globally above) — fine here: a correctly-
    // matched button is expected to fail at the network step, just not with
    // config_mismatch. The mismatched one must never reach that step at all.
    $client = new HomeAssistantClient($config);

    $mismatched = $actions->execute('mismatched', $client);
    check(
        'switch.* entity with kind input_boolean_toggle is rejected as config_mismatch',
        $mismatched['ok'] === false && ($mismatched['error'] ?? '') === 'config_mismatch',
        $failures,
        $passed
    );

    $correct = $actions->execute('correct', $client);
    check(
        'a correctly-matched kind/entity pair is not rejected as config_mismatch',
        ($correct['error'] ?? '') !== 'config_mismatch',
        $failures,
        $passed
    );
}

echo "\n== ActionRegistry: reserved visibility-toggle button_id ==\n";
{
    // The always-visible eye icon (index.html/app.js) reuses this exact
    // pipeline via a reserved id — it must never collide with a real
    // config.php button id, and must resolve control_entities.buttons_visible
    // rather than anything in the 'buttons' map.
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig();
    $actions = new ActionRegistry($config, $lockDir);
    $client = new HomeAssistantClient($config); // unroutable HA_BASE_URL, set globally above

    check(
        'reserved visibility-toggle id is a known button',
        $actions->isKnownButton(ActionRegistry::VISIBILITY_TOGGLE_ID),
        $failures,
        $passed
    );

    $result = $actions->execute(ActionRegistry::VISIBILITY_TOGGLE_ID, $client);
    check(
        'visibility toggle resolves buttons_visible (input_boolean.*) and attempts the HA call, not config_mismatch',
        $result['ok'] === false && ($result['error'] ?? '') === 'ha_call_failed',
        $failures,
        $passed
    );
}

echo "\n== ActionRegistry: visibility-toggle rejects a misconfigured buttons_visible entity ==\n";
{
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig([
        'control_entities' => [
            'buttons_visible' => 'switch.not_an_input_boolean',
        ],
    ]);
    $actions = new ActionRegistry($config, $lockDir);
    $client = new HomeAssistantClient($config);

    $result = $actions->execute(ActionRegistry::VISIBILITY_TOGGLE_ID, $client);
    check(
        'a non-input_boolean buttons_visible entity is rejected as config_mismatch, never called',
        $result['ok'] === false && ($result['error'] ?? '') === 'config_mismatch',
        $failures,
        $passed
    );
}

echo "\n== ActionRegistry: mode-toggle target resolution (pure logic) ==\n";
{
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig();
    $actions = new ActionRegistry($config, $lockDir);

    check(
        'currently "slideshow" toggles to "helios"',
        callPrivate($actions, 'resolveModeToggleTarget', ['slideshow']) === 'helios',
        $failures,
        $passed
    );
    check(
        'currently "helios" toggles to "slideshow"',
        callPrivate($actions, 'resolveModeToggleTarget', ['helios']) === 'slideshow',
        $failures,
        $passed
    );
    check(
        'any other mode (dashboard) falls back to "slideshow", not left as-is',
        callPrivate($actions, 'resolveModeToggleTarget', ['dashboard']) === 'slideshow',
        $failures,
        $passed
    );
    check(
        'unreadable/empty current state also falls back to "slideshow"',
        callPrivate($actions, 'resolveModeToggleTarget', ['']) === 'slideshow',
        $failures,
        $passed
    );
}

echo "\n== ActionRegistry: reserved mode-toggle button_id ==\n";
{
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig();
    $actions = new ActionRegistry($config, $lockDir);
    $client = new HomeAssistantClient($config); // unroutable HA_BASE_URL, set globally above

    check(
        'reserved mode-toggle id is a known button',
        $actions->isKnownButton(ActionRegistry::MODE_TOGGLE_ID),
        $failures,
        $passed
    );

    $result = $actions->execute(ActionRegistry::MODE_TOGGLE_ID, $client);
    check(
        'mode toggle resolves control_entities.mode (input_select.*) and attempts the HA call, not config_mismatch',
        $result['ok'] === false && ($result['error'] ?? '') === 'ha_call_failed',
        $failures,
        $passed
    );
}

echo "\n== ActionRegistry: mode-toggle rejects a misconfigured mode entity ==\n";
{
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig([
        'control_entities' => [
            'mode' => 'sensor.not_an_input_select',
        ],
    ]);
    $actions = new ActionRegistry($config, $lockDir);
    $client = new HomeAssistantClient($config);

    $result = $actions->execute(ActionRegistry::MODE_TOGGLE_ID, $client);
    check(
        'a non-input_select mode entity is rejected as config_mismatch, never called',
        $result['ok'] === false && ($result['error'] ?? '') === 'config_mismatch',
        $failures,
        $passed
    );
}

echo "\n== StateBuilder: unknown/unavailable normalization ==\n";
{
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig();
    $actions = new ActionRegistry($config, $lockDir);
    $stateBuilder = new StateBuilder($config, $actions, sys_get_temp_dir() . '/wt_test_state_' . uniqid());

    $sensorCfg = ['entity' => 'sensor.garten_temperatur', 'unit' => '°C'];

    $okSensor = callPrivate($stateBuilder, 'buildSensor', [
        ['sensor.garten_temperatur' => ['state' => '8.4', 'attributes' => []]],
        $sensorCfg,
    ]);
    $unavailableSensor = callPrivate($stateBuilder, 'buildSensor', [
        ['sensor.garten_temperatur' => ['state' => 'unavailable', 'attributes' => []]],
        $sensorCfg,
    ]);
    $unknownSensor = callPrivate($stateBuilder, 'buildSensor', [
        ['sensor.garten_temperatur' => ['state' => 'unknown', 'attributes' => []]],
        $sensorCfg,
    ]);
    $missingSensor = callPrivate($stateBuilder, 'buildSensor', [
        [], // entity fetch failed entirely (null in the caller, not present here)
        $sensorCfg,
    ]);

    check('normal numeric state passes through with available=true', $okSensor['available'] === true && $okSensor['state'] === '8.4', $failures, $passed);
    check('"unavailable" is normalized to available=false, state=null', $unavailableSensor['available'] === false && $unavailableSensor['state'] === null, $failures, $passed);
    check('"unknown" is normalized to available=false, state=null', $unknownSensor['available'] === false && $unknownSensor['state'] === null, $failures, $passed);
    check('a missing/failed entity fetch is also normalized to available=false', $missingSensor['available'] === false, $failures, $passed);
}

echo "\n== StateBuilder: ETag is stable across a server_time-only change ==\n";
{
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig();
    $actions = new ActionRegistry($config, $lockDir);
    $stateBuilder = new StateBuilder($config, $actions, sys_get_temp_dir() . '/wt_test_state_' . uniqid());

    $payloadA = ['revision' => 1, 'mode' => 'dashboard', 'server_time' => '2026-01-01T00:00:00Z'];
    $payloadB = ['revision' => 1, 'mode' => 'dashboard', 'server_time' => '2026-01-01T00:00:04Z'];
    $payloadC = ['revision' => 2, 'mode' => 'dashboard', 'server_time' => '2026-01-01T00:00:04Z'];

    check(
        'ETag unchanged when only server_time differs (so 304 works across polls)',
        $stateBuilder->computeEtag($payloadA) === $stateBuilder->computeEtag($payloadB),
        $failures,
        $passed
    );
    check(
        'ETag changes when actual content (revision) differs',
        $stateBuilder->computeEtag($payloadA) !== $stateBuilder->computeEtag($payloadC),
        $failures,
        $passed
    );
}

echo "\n== BackgroundRepository: opaque IDs, no path traversal ==\n";
{
    $fixtureDir = sys_get_temp_dir() . '/wt_test_photos_' . uniqid();
    mkdir($fixtureDir);
    file_put_contents($fixtureDir . '/sample.jpg', str_repeat("\xFF", 16));
    file_put_contents($fixtureDir . '/clip.mp4', str_repeat("\x00", 16));
    file_put_contents($fixtureDir . '/notes.txt', 'ignored, not an allowed extension');

    $cacheDir = sys_get_temp_dir() . '/wt_test_bgcache_' . uniqid();
    $config = makeTempConfig([
        'slideshow' => [
            'source_dir' => $fixtureDir,
            'cache_dir' => $cacheDir,
            'max_width' => 800,
            'max_height' => 600,
            'allowed_image_ext' => ['jpg', 'jpeg', 'png', 'webp'],
            'allowed_video_ext' => ['mp4'],
        ],
    ]);
    $repo = new BackgroundRepository($config);

    $items = $repo->listMedia('sequential');
    $types = array_column($items, 'type');

    check('exactly the 2 allowed media files are listed (txt filtered out)', count($items) === 2, $failures, $passed);
    check('both an image and a video are included, not filtered by type', in_array('image', $types, true) && in_array('video', $types, true), $failures, $passed);
    check(
        'listed IDs are opaque hashes, not filenames/paths',
        !str_contains((string) json_encode($items), 'sample.jpg') && !str_contains((string) json_encode($items), $fixtureDir),
        $failures,
        $passed
    );
    check('resolve() rejects an unknown/forged id', $repo->resolve('deadbeef') === null, $failures, $passed);
    check('resolve() rejects a path-traversal attempt', $repo->resolve('../../../etc/passwd') === null, $failures, $passed);

    $realId = $items[0]['id'];
    $resolved = $repo->resolve($realId);
    check('resolve() accepts a real listed id', $resolved !== null, $failures, $passed);
}

echo "\n== BackgroundRepository: filling the area a photo leaves free ==\n";
{
    check('German helper option maps to blur', BackgroundRepository::normalizeFillMode('unscharf') === 'blur', $failures, $passed);
    check('German helper option maps to average', BackgroundRepository::normalizeFillMode('Durchschnittsfarbe') === 'average', $failures, $passed);
    check('German helper option maps to black', BackgroundRepository::normalizeFillMode('schwarz', 'blur') === 'black', $failures, $passed);
    check('unknown value gives the fallback', BackgroundRepository::normalizeFillMode('unavailable', 'blur') === 'blur', $failures, $passed);
    check('unknown value and unknown fallback give black', BackgroundRepository::normalizeFillMode('', 'nonsense') === 'black', $failures, $passed);

    if (!extension_loaded('gd')) {
        echo "  skip - GD not loaded\n";
    } else {
        $fixtureDir = sys_get_temp_dir() . '/wt_test_fill_' . uniqid();
        mkdir($fixtureDir);
        // a red portrait photo, and one that already has the target's shape
        $portrait = imagecreatetruecolor(300, 600);
        imagefill($portrait, 0, 0, imagecolorallocate($portrait, 200, 30, 30));
        imagejpeg($portrait, $fixtureDir . '/portrait.jpg', 95);
        $full = imagecreatetruecolor(1600, 1200);
        imagejpeg($full, $fixtureDir . '/full.jpg', 95);

        $config = makeTempConfig([
            'slideshow' => [
                'source_dir' => $fixtureDir,
                'cache_dir' => sys_get_temp_dir() . '/wt_test_fillcache_' . uniqid(),
                'max_width' => 800,
                'max_height' => 600,
            ],
        ]);
        $repo = new BackgroundRepository($config);
        $byName = [];
        foreach ($repo->listMedia('sequential') as $listed) {
            $item = $repo->resolve($listed['id']);
            $byName[basename($item['path'])] = $item;
        }

        $black = getimagesize($repo->servePath($byName['portrait.jpg']));
        check('black keeps the photo in its own shape', $black[0] === 300 && $black[1] === 600, $failures, $passed);

        foreach (['blur', 'average'] as $mode) {
            $path = $repo->servePath($byName['portrait.jpg'], $mode);
            $size = getimagesize($path);
            check("$mode gives a picture of the full target size", $size[0] === 800 && $size[1] === 600, $failures, $passed);
            $img = imagecreatefromjpeg($path);
            $edge = imagecolorat($img, 20, 300);
            $center = imagecolorat($img, 400, 300);
            check("$mode fills the border with the photo's colour, not black", (($edge >> 16) & 0xFF) > 100 && (($edge >> 8) & 0xFF) < 90, $failures, $passed);
            check("$mode keeps the photo itself in the middle", (($center >> 16) & 0xFF) > 180, $failures, $passed);
        }
        check('the variants are separate cache files', $repo->servePath($byName['portrait.jpg'], 'blur') !== $repo->servePath($byName['portrait.jpg'], 'average'), $failures, $passed);
        check('a second request is served from the cache', $repo->servePath($byName['portrait.jpg'], 'blur') === $repo->servePath($byName['portrait.jpg'], 'blur'), $failures, $passed);
        check(
            'a photo that already fills the target gets no second file',
            $repo->servePath($byName['full.jpg'], 'blur') === $repo->servePath($byName['full.jpg']),
            $failures,
            $passed
        );
        check('an unknown mode is served as black', $repo->servePath($byName['portrait.jpg'], 'nonsense') === $repo->servePath($byName['portrait.jpg']), $failures, $passed);
    }
}

echo "\n== CameraGateway: unknown camera IDs are rejected ==\n";
{
    $config = makeTempConfig();
    $gateway = new CameraGateway($config);

    check('known camera id (from config.example.php) accepted', $gateway->isKnownCamera('eingang'), $failures, $passed);
    check('unknown camera id rejected', !$gateway->isKnownCamera('does_not_exist'), $failures, $passed);
    check(
        'raw entity_id cannot be used as a camera id (no client-controlled entity)',
        !$gateway->isKnownCamera('camera.eingang_high_resolution_channel'),
        $failures,
        $passed
    );
    check('unknown camera has no resolvable entity', $gateway->getCameraEntity('does_not_exist') === null, $failures, $passed);
    check('known camera resolves to its configured entity', $gateway->getCameraEntity('eingang') === 'camera.eingang_high_resolution_channel', $failures, $passed);

    // config.example.php's 'eingang' camera has no 'ptz' key at all.
    check('a camera with no ptz config has no presets', $gateway->listPresets('eingang') === [], $failures, $passed);
    check('a camera with no ptz config accepts no preset slot', !$gateway->isKnownPreset('eingang', 1), $failures, $passed);
}

echo "\n== CameraGateway: PTZ presets ==\n";
{
    $config = makeTempConfig([
        'camera_motion' => [
            'cameras' => [
                'eingang' => [
                    'label' => 'Eingang',
                    'camera_entity' => 'camera.eingang_high_resolution_channel',
                    'ptz' => [
                        'protect_camera_id' => 'unifi-protect-internal-id',
                        'presets' => [1 => 'Straße', 2 => 'Garageneinfahrt'],
                    ],
                ],
            ],
        ],
    ]);
    $gateway = new CameraGateway($config);
    $unconfiguredClient = new UnifiProtectClient($config); // no PROTECT_API_KEY/PROTECT_BASE_URL set in the test env

    check(
        'listPresets returns the configured slots in order',
        $gateway->listPresets('eingang') === [
            ['slot' => 1, 'label' => 'Straße'],
            ['slot' => 2, 'label' => 'Garageneinfahrt'],
        ],
        $failures,
        $passed
    );
    check('a configured slot is known', $gateway->isKnownPreset('eingang', 1), $failures, $passed);
    check('an unconfigured slot number is rejected', !$gateway->isKnownPreset('eingang', 99), $failures, $passed);

    $unknownCamera = $gateway->gotoPreset('does_not_exist', 1, $unconfiguredClient);
    check(
        'gotoPreset on an unknown camera never reaches the preset check',
        $unknownCamera['ok'] === false && ($unknownCamera['error'] ?? '') === 'unknown_preset',
        $failures,
        $passed
    );

    $unknownSlot = $gateway->gotoPreset('eingang', 99, $unconfiguredClient);
    check(
        'gotoPreset rejects an unconfigured slot before calling UniFi Protect',
        $unknownSlot['ok'] === false && ($unknownSlot['error'] ?? '') === 'unknown_preset',
        $failures,
        $passed
    );

    $notConfigured = $gateway->gotoPreset('eingang', 1, $unconfiguredClient);
    check(
        'a known camera+slot with PROTECT_API_KEY/PROTECT_BASE_URL unset fails as ptz_call_failed, not silently "ok"',
        $notConfigured['ok'] === false && ($notConfigured['error'] ?? '') === 'ptz_call_failed',
        $failures,
        $passed
    );
}

echo "\n== CameraGateway: PTZ preset rejects a camera with no protect_camera_id ==\n";
{
    $config = makeTempConfig([
        'camera_motion' => [
            'cameras' => [
                'eingang' => [
                    'label' => 'Eingang',
                    'camera_entity' => 'camera.eingang_high_resolution_channel',
                    'ptz' => [
                        // protect_camera_id missing — a config authoring mistake.
                        'presets' => [1 => 'Straße'],
                    ],
                ],
            ],
        ],
    ]);
    $gateway = new CameraGateway($config);
    $client = new UnifiProtectClient($config);

    $result = $gateway->gotoPreset('eingang', 1, $client);
    check(
        'a preset with no protect_camera_id configured is rejected as config_mismatch, never called',
        $result['ok'] === false && ($result['error'] ?? '') === 'config_mismatch',
        $failures,
        $passed
    );
}

echo "\n== StateBuilder: camera motion mapping ==\n";
{
    $lockDir = sys_get_temp_dir() . '/wt_test_locks_' . uniqid();
    $config = makeTempConfig([
        'camera_motion' => [
            'cameras' => [
                'eingang' => [
                    'label' => 'Eingang',
                    'camera_entity' => 'camera.eingang_high_resolution_channel',
                    'trigger_entities' => [
                        'binary_sensor.eingang_bewegung',
                        'binary_sensor.eingang_person_erkannt',
                    ],
                ],
            ],
        ],
    ]);
    $actions = new ActionRegistry($config, $lockDir);
    $stateBuilder = new StateBuilder($config, $actions, sys_get_temp_dir() . '/wt_test_state_' . uniqid());
    $camerasConfig = $config->getArray('camera_motion')['cameras'];

    $onCamera = callPrivate($stateBuilder, 'buildCameras', [
        ['binary_sensor.eingang_bewegung' => ['state' => 'on', 'attributes' => []]],
        $camerasConfig,
    ]);
    $offCamera = callPrivate($stateBuilder, 'buildCameras', [
        ['binary_sensor.eingang_bewegung' => ['state' => 'off', 'attributes' => []]],
        $camerasConfig,
    ]);
    $unavailableCamera = callPrivate($stateBuilder, 'buildCameras', [
        ['binary_sensor.eingang_bewegung' => ['state' => 'unavailable', 'attributes' => []]],
        $camerasConfig,
    ]);
    $missingCamera = callPrivate($stateBuilder, 'buildCameras', [
        [], // entity fetch failed entirely
        $camerasConfig,
    ]);
    // Regression test for a real report: a UniFi Protect camera can trigger
    // its "person erkannt" sensor without the generic "bewegung" sensor ever
    // firing (e.g. a car only trips "Fahrzeug erkannt") — the primary
    // motion_entity alone missed real events. Any configured trigger sensor
    // being "on" must count, not just the first one.
    $secondaryOnly = callPrivate($stateBuilder, 'buildCameras', [
        [
            'binary_sensor.eingang_bewegung' => ['state' => 'off', 'attributes' => []],
            'binary_sensor.eingang_person_erkannt' => ['state' => 'on', 'attributes' => []],
        ],
        $camerasConfig,
    ]);

    check('motion sensor "on" maps to motion=true', $onCamera[0]['motion'] === true && $onCamera[0]['id'] === 'eingang' && $onCamera[0]['label'] === 'Eingang', $failures, $passed);
    check('motion sensor "off" maps to motion=false', $offCamera[0]['motion'] === false, $failures, $passed);
    check(
        '"unavailable" motion sensor falls back to motion=false, not stuck showing the camera',
        $unavailableCamera[0]['motion'] === false,
        $failures,
        $passed
    );
    check('a missing/failed entity fetch is also normalized to motion=false', $missingCamera[0]['motion'] === false, $failures, $passed);
    check(
        'a secondary trigger sensor (e.g. "Person erkannt") being "on" triggers motion even while the primary one is "off"',
        $secondaryOnly[0]['motion'] === true,
        $failures,
        $passed
    );
}

echo "\n== CalendarDataMapper: location is stripped server-side for show_location=false ==\n";
{
    $config = makeTempConfig();
    $mapper = new CalendarDataMapper($config);
    $tz = new DateTimeZone('Europe/Berlin');

    $muellSource = ['entity' => 'calendar.mullabfuhr_2026', 'label' => 'Müllabfuhr', 'icon' => '🗑️', 'show_location' => false];
    $terminSource = ['entity' => 'calendar.familie', 'label' => 'Termine', 'icon' => '📅', 'show_location' => true];

    $rawAllDay = [[
        'uid' => 'abc-1',
        'summary' => 'Restmüll',
        'location' => 'Should never appear', // present in raw data on purpose — must still be dropped
        'start' => ['date' => '2026-08-24'],
        'end' => ['date' => '2026-08-25'],
    ]];
    $muellEvents = callPrivate($mapper, 'normalizeEvents', [$rawAllDay, 'muell', $muellSource, $tz]);

    check('all-day trash event is marked all_day=true', $muellEvents[0]['all_day'] === true, $failures, $passed);
    check(
        'location is stripped for a show_location=false source even though the raw event has one',
        $muellEvents[0]['location'] === null,
        $failures,
        $passed
    );
    check('summary/icon/source are carried through', $muellEvents[0]['summary'] === 'Restmüll' && $muellEvents[0]['source'] === 'muell' && $muellEvents[0]['icon'] === '🗑️', $failures, $passed);

    $rawTimed = [[
        'uid' => 'def-2',
        'summary' => 'Zahnarzt',
        'location' => 'Praxis Müller',
        'start' => ['dateTime' => '2026-08-25T09:00:00+02:00'],
        'end' => ['dateTime' => '2026-08-25T10:00:00+02:00'],
    ]];
    $terminEvents = callPrivate($mapper, 'normalizeEvents', [$rawTimed, 'termine', $terminSource, $tz]);

    check('timed event is marked all_day=false', $terminEvents[0]['all_day'] === false, $failures, $passed);
    check('location is kept for a show_location=true source', $terminEvents[0]['location'] === 'Praxis Müller', $failures, $passed);

    $rawEmptyLocation = [[
        'uid' => 'ghi-3',
        'summary' => 'Telefonat',
        'location' => '   ', // blank/whitespace-only
        'start' => ['dateTime' => '2026-08-25T11:00:00+02:00'],
    ]];
    $emptyLocationEvents = callPrivate($mapper, 'normalizeEvents', [$rawEmptyLocation, 'termine', $terminSource, $tz]);
    check(
        'a blank/whitespace-only location normalizes to null, not an empty-looking chip line',
        $emptyLocationEvents[0]['location'] === null,
        $failures,
        $passed
    );

    $rawMalformed = [[
        'uid' => 'jkl-4',
        'summary' => 'Kaputter Eintrag',
        // no 'start' key at all
    ]];
    $malformedEvents = callPrivate($mapper, 'normalizeEvents', [$rawMalformed, 'termine', $terminSource, $tz]);
    check('an event with no resolvable start is skipped, not crashing the whole list', $malformedEvents === [], $failures, $passed);
}

echo "\n== CalendarDataMapper: per-event category color resolution ==\n";
{
    $config = makeTempConfig();
    $mapper = new CalendarDataMapper($config);
    $tz = new DateTimeZone('Europe/Berlin');

    $muellSource = [
        'entity' => 'calendar.mullabfuhr_2026',
        'label' => 'Müllabfuhr',
        'icon' => '🗑️',
        'show_location' => false,
        'accent_color' => '#6b7280',
        'categories' => [
            'restmuell' => ['keywords' => ['restmüll', 'restabfall'], 'color' => '#3b3f42'],
            'wertstoff' => ['keywords' => ['wertstoff', 'gelbe tonne', 'gelber sack'], 'color' => '#f5c518'],
            'biomuell' => ['keywords' => ['biomüll', 'bioabfall', 'biotonne'], 'color' => '#1b5e20'],
            'papier' => ['keywords' => ['papier', 'altpapier'], 'color' => '#1565c0'],
        ],
    ];
    $terminSource = ['entity' => 'calendar.familie', 'label' => 'Termine', 'icon' => '📅', 'show_location' => true, 'accent_color' => '#a855f7'];

    $rawFourBins = [
        ['uid' => 'r1', 'summary' => 'Restmüll', 'start' => ['date' => '2026-08-24']],
        ['uid' => 'r2', 'summary' => 'Wertstoff', 'start' => ['date' => '2026-08-25']],
        ['uid' => 'r3', 'summary' => 'Bioabfall, wöchentlich', 'start' => ['date' => '2026-08-26']], // real municipal wording, not "Biomüll"
        ['uid' => 'r4', 'summary' => 'Altpapiertonne', 'start' => ['date' => '2026-08-27']], // "altpapier" keyword as a substring, not the whole title
        ['uid' => 'r5', 'summary' => 'Sperrmüll', 'start' => ['date' => '2026-08-28']], // matches no configured keyword
    ];
    $binEvents = callPrivate($mapper, 'normalizeEvents', [$rawFourBins, 'muell', $muellSource, $tz]);

    check('Restmüll gets its configured anthracite color', $binEvents[0]['color'] === '#3b3f42', $failures, $passed);
    check('Wertstoff gets its configured yellow color', $binEvents[1]['color'] === '#f5c518', $failures, $passed);
    check('"Bioabfall" (a synonym keyword, not "Biomüll" itself) still resolves to the dark-green color', $binEvents[2]['color'] === '#1b5e20', $failures, $passed);
    check('a keyword matching as a substring of a longer title ("Altpapier" in "Altpapiertonne") still resolves', $binEvents[3]['color'] === '#1565c0', $failures, $passed);
    check('an unmatched title falls back to the source\'s accent_color, not an empty/default value', $binEvents[4]['color'] === '#6b7280', $failures, $passed);

    $rawFamilyEvent = [['uid' => 'f1', 'summary' => 'Geburtstag', 'start' => ['dateTime' => '2026-08-25T18:00:00+02:00']]];
    $familyEvents = callPrivate($mapper, 'normalizeEvents', [$rawFamilyEvent, 'termine', $terminSource, $tz]);
    check('a source with no categories configured just uses its accent_color', $familyEvents[0]['color'] === '#a855f7', $failures, $passed);
}

echo "\n== CalendarDataMapper: window resolution ==\n";
{
    $config = makeTempConfig();
    $mapper = new CalendarDataMapper($config);
    $tz = new DateTimeZone('Europe/Berlin');

    [$start, $end] = callPrivate($mapper, 'resolveWindow', [['window_days' => 2], $tz]);

    check('window start is midnight', $start->format('H:i:s') === '00:00:00', $failures, $passed);
    check(
        'window_days=2 spans exactly 3 days (today + 2 more), not 2',
        $start->diff($end)->days === 3,
        $failures,
        $passed
    );

    [$startZero, $endZero] = callPrivate($mapper, 'resolveWindow', [['window_days' => 0], $tz]);
    check('window_days=0 spans exactly today (1 day)', $startZero->diff($endZero)->days === 1, $failures, $passed);
}

echo "\n== CameraGateway: NVR cameras (nvr_channel instead of camera_entity) ==\n";
{
    $config = makeTempConfig([
        'camera_motion' => [
            'cameras' => [
                'parkplatz' => ['label' => 'Parkplatz', 'nvr_channel' => 0],
                'eingang' => ['label' => 'Eingang', 'camera_entity' => 'camera.eingang_high_resolution_channel'],
                'kaputt' => ['label' => 'Kaputt', 'nvr_channel' => '0; rm -rf /'],
            ],
        ],
    ]);
    $gateway = new CameraGateway($config);
    check('NVR camera is a known camera', $gateway->isKnownCamera('parkplatz'), $failures, $passed);
    check('NVR camera resolves to its channel', $gateway->getNvrChannel('parkplatz') === 0, $failures, $passed);
    check('NVR camera has no HA entity', $gateway->getCameraEntity('parkplatz') === null, $failures, $passed);
    check('HA camera has no NVR channel', $gateway->getNvrChannel('eingang') === null, $failures, $passed);
    check('a non-integer nvr_channel is ignored', $gateway->getNvrChannel('kaputt') === null, $failures, $passed);
}

echo "\n== StateBuilder: archive layer settings ==\n";
{
    $actions = new ActionRegistry(makeTempConfig(), sys_get_temp_dir() . '/wt_test_locks_' . uniqid());
    $build = fn (array $over) => callPrivate(
        new StateBuilder(makeTempConfig($over), $actions, sys_get_temp_dir() . '/wt_test_state_' . uniqid()),
        'buildArchive',
        []
    );
    $archive = $build(['archive' => ['url' => 'https://kameras.lan:8443/cameras/?tablet#archiv', 'auto_close_minutes' => 5]]);
    check('archive url is passed on', ($archive['url'] ?? '') === 'https://kameras.lan:8443/cameras/?tablet#archiv', $failures, $passed);
    check('auto close is given in seconds', ($archive['auto_close_seconds'] ?? 0) === 300, $failures, $passed);
    check('no archive url = no archive', $build(['archive' => ['url' => '']]) === null, $failures, $passed);
    check('a non-http url is rejected', $build(['archive' => ['url' => 'javascript:alert(1)']]) === null, $failures, $passed);
}

echo "\n== StateBuilder: camera group buttons ==\n";
{
    $actions = new ActionRegistry(makeTempConfig(), sys_get_temp_dir() . '/wt_test_locks_' . uniqid());
    $builder = new StateBuilder(makeTempConfig(), $actions, sys_get_temp_dir() . '/wt_test_state_' . uniqid());
    $cameras = array_fill_keys(['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['label' => 'X']);
    $groups = callPrivate($builder, 'buildCameraGroups', [[
        'camera_groups' => [
            'eins' => ['label' => 'Eins', 'cameras' => ['a', 'b', 'gibt_es_nicht', 'a']],
            'leer' => ['label' => 'Leer', 'cameras' => ['gibt_es_nicht']],
            'viele' => ['label' => 'Viele', 'cameras' => ['a', 'b', 'c', 'd', 'e', 'f', 'g']],
        ],
    ], $cameras]);
    check('unknown and duplicate camera ids are dropped', ($groups[0]['cameras'] ?? null) === ['a', 'b'], $failures, $passed);
    check('a group without known cameras is left out', count($groups) === 2, $failures, $passed);
    check('a group shows at most 6 cameras', count($groups[1]['cameras'] ?? []) === 6, $failures, $passed);
    check('no camera_groups = no group buttons', callPrivate($builder, 'buildCameraGroups', [[], $cameras]) === [], $failures, $passed);
}

echo "\n== StateBuilder: archive link of the center note ==\n";
{
    $actions = new ActionRegistry(makeTempConfig(), sys_get_temp_dir() . '/wt_test_locks_' . uniqid());
    $builder = new StateBuilder(makeTempConfig(), $actions, sys_get_temp_dir() . '/wt_test_state_' . uniqid());
    $link = fn (string $v) => callPrivate($builder, 'archiveLinkFragment', [$v]);
    $good = 'date=2026-11-29&t=1795944380&cams=unifi:einfahrt,unifi:hof,nvr:0,unifi:wiese,nvr:2';
    check('a normal archive link is passed on', $link($good) === $good, $failures, $passed);
    check('empty stays empty', $link('') === '', $failures, $passed);
    check('a link without date is dropped', $link('t=1795944380&cams=nvr:0') === '', $failures, $passed);
    check('markup/script characters are dropped', $link('date=2026-11-29&t=1"><script>') === '', $failures, $passed);
    check('a hash or path cannot be smuggled in', $link('date=2026-11-29#x/../') === '', $failures, $passed);
}

echo "\n" . str_repeat('-', 50) . "\n";
echo "$passed passed, " . count($failures) . " failed\n";
if ($failures !== []) {
    echo "Failed:\n";
    foreach ($failures as $f) {
        echo "  - $f\n";
    }
    exit(1);
}
exit(0);
