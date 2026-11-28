<?php
declare(strict_types=1);

namespace Walltablet;

require_once __DIR__ . '/../src/bootstrap.php';

$checks = [
    'config_present' => is_file(__DIR__ . '/../config/config.php'),
    'ha_env_present' => getenv('HA_BASE_URL') !== false && getenv('HA_TOKEN') !== false,
    'cache_writable' => is_writable(__DIR__ . '/../cache') || @mkdir(__DIR__ . '/../cache', 0775, true),
    'gd_available' => extension_loaded('gd'),
    'curl_available' => extension_loaded('curl'),
];

$ok = $checks['config_present'] && $checks['ha_env_present'] && $checks['cache_writable'] && $checks['curl_available'];
// gd_available is reported but not required for a healthy status — its absence
// only means slideshow images are served unresized (see BackgroundRepository).

header('Cache-Control: no-store');
jsonResponse([
    'status' => $ok ? 'ok' : 'degraded',
    'checks' => $checks,
    'time' => (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format(DATE_ATOM),
], $ok ? 200 : 503);
