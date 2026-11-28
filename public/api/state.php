<?php
declare(strict_types=1);

namespace Walltablet;

require_once __DIR__ . '/../../src/bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    jsonResponse(['error' => 'method_not_allowed'], 405);
}

$cacheFile = __DIR__ . '/../../cache/state/state_cache.json';
$cacheDir = dirname($cacheFile);
if (!is_dir($cacheDir)) {
    mkdir($cacheDir, 0775, true);
}

$config = new Config();
$cacheTtl = (float) $config->get('state_cache_ttl', 3);

// Small serverside cache so several tablets (or fast repeat polls) don't
// each trigger a fresh round-trip to Home Assistant.
$payload = null;
if (is_file($cacheFile) && (microtime(true) - filemtime($cacheFile)) < $cacheTtl) {
    $raw = file_get_contents($cacheFile);
    $decoded = $raw !== false ? json_decode($raw, true) : null;
    if (is_array($decoded)) {
        $payload = $decoded;
    }
}

$actions = new ActionRegistry($config, __DIR__ . '/../../cache/state');
$stateBuilder = new StateBuilder($config, $actions, __DIR__ . '/../../cache/state');

if ($payload === null) {
    $client = new HomeAssistantClient($config);
    $payload = $stateBuilder->build($client);

    // Helios live power chips ride along in state.php (4s cadence) so the
    // tablet doesn't open a second polling loop while Helios is on screen;
    // history stays on its own slower, separately-cached endpoint.
    $heliosMapper = new HeliosDataMapper($config);
    $payload['helios_live'] = $heliosMapper->buildLiveEnergy($client);

    $tmp = $cacheFile . '.tmp';
    if (file_put_contents($tmp, (string) json_encode($payload)) !== false) {
        rename($tmp, $cacheFile);
    }
}

$etag = $stateBuilder->computeEtag($payload);
header('Cache-Control: no-cache, must-revalidate');
header('ETag: ' . $etag);

$ifNoneMatch = $_SERVER['HTTP_IF_NONE_MATCH'] ?? '';
if ($ifNoneMatch !== '' && trim($ifNoneMatch) === $etag) {
    http_response_code(304);
    exit;
}

jsonResponse($payload);
