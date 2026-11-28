<?php
declare(strict_types=1);

namespace Walltablet;

require_once __DIR__ . '/../../src/bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    jsonResponse(['error' => 'method_not_allowed'], 405);
}

$config = new Config();
$cacheTtl = (float) ($config->getArray('calendars')['cache_ttl'] ?? 900);
$cacheDir = __DIR__ . '/../../cache/state';
if (!is_dir($cacheDir)) {
    mkdir($cacheDir, 0775, true);
}
// Deliberately its own cache file/TTL, decoupled from state.php's 3s/4s
// cadence — a calendar range query is heavier than a plain entity-state
// read and events don't change minute to minute, so there's no reason to
// ask Home Assistant anywhere near that often (see README/plan notes).
$cacheFile = $cacheDir . '/calendar_upcoming.json';
$lastGoodFile = $cacheDir . '/calendar_last_good.json';

$payload = null;
if (is_file($cacheFile) && (microtime(true) - filemtime($cacheFile)) < $cacheTtl) {
    $raw = file_get_contents($cacheFile);
    $decoded = $raw !== false ? json_decode($raw, true) : null;
    if (is_array($decoded)) {
        $payload = $decoded;
    }
}

if ($payload === null) {
    $client = new HomeAssistantClient($config);
    $mapper = new CalendarDataMapper($config);
    $payload = $mapper->buildUpcoming($client);

    if ($payload['stale']) {
        // At least one calendar source failed this round — prefer the last
        // known-good event list over a half-empty chip, same principle as
        // StateBuilder::mergeWithLastGood() in state.php.
        $lastGoodRaw = is_file($lastGoodFile) ? file_get_contents($lastGoodFile) : false;
        $lastGood = $lastGoodRaw !== false ? json_decode($lastGoodRaw, true) : null;
        if (is_array($lastGood)) {
            $lastGood['stale'] = true;
            $payload = $lastGood;
        }
    } else {
        $tmp = $lastGoodFile . '.tmp';
        if (file_put_contents($tmp, (string) json_encode($payload)) !== false) {
            rename($tmp, $lastGoodFile);
        }
    }

    $tmp = $cacheFile . '.tmp';
    if (file_put_contents($tmp, (string) json_encode($payload)) !== false) {
        rename($tmp, $cacheFile);
    }
}

$etag = 'W/"' . md5((string) json_encode($payload)) . '"';
header('Cache-Control: private, max-age=' . (int) $cacheTtl);
header('ETag: ' . $etag);

$ifNoneMatch = $_SERVER['HTTP_IF_NONE_MATCH'] ?? '';
if (trim($ifNoneMatch) === $etag) {
    http_response_code(304);
    exit;
}

jsonResponse($payload);
