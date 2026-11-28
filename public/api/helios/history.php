<?php
declare(strict_types=1);

namespace Walltablet;

require_once __DIR__ . '/../../../src/bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    jsonResponse(['error' => 'method_not_allowed'], 405);
}

$period = $_GET['period'] ?? 'today';
if (!in_array($period, ['today', 'yesterday'], true)) {
    jsonResponse(['error' => 'invalid_period'], 400);
}

$config = new Config();
$cacheTtl = (float) ($config->getArray('helios')['history_cache_ttl'] ?? 60);
$cacheDir = __DIR__ . '/../../../cache/state';
if (!is_dir($cacheDir)) {
    mkdir($cacheDir, 0775, true);
}
$cacheFile = $cacheDir . '/helios_history_' . $period . '.json';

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
    $mapper = new HeliosDataMapper($config);
    $payload = $mapper->buildHistory($client, $period);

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
