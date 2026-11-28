<?php
declare(strict_types=1);

namespace Walltablet;

require_once __DIR__ . '/../../src/bootstrap.php';

/**
 * Slide interval in seconds — read from the pre-existing HA helper
 * input_number.bildershow_geschwindigkeit_wechsel (never created or
 * modified by walltablet, only read) if configured and reachable;
 * config.php's default_interval is the fallback for a missing entity,
 * an unreachable/timed-out Home Assistant, or an unknown/unavailable state.
 */
function resolveIntervalSeconds(Config $config): int
{
    $slideshow = $config->getArray('slideshow');
    $fallback = (int) ($slideshow['default_interval'] ?? 45);
    $entity = (string) ($slideshow['interval_entity'] ?? '');

    if ($entity === '') {
        return $fallback;
    }

    $client = new HomeAssistantClient($config);
    $state = $client->getState($entity);

    if ($state === null || !is_numeric($state['state'])) {
        return $fallback;
    }

    $seconds = (int) round((float) $state['state']);
    return $seconds > 0 ? $seconds : $fallback;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    jsonResponse(['error' => 'method_not_allowed'], 405);
}

$config = new Config();
$repo = new BackgroundRepository($config);

// order: sequential (default) | random | single
// single_id: required when order=single — set by HA via input_select.walltablet_background
$order = $_GET['order'] ?? 'sequential';
if (!in_array($order, ['sequential', 'random', 'single'], true)) {
    $order = 'sequential';
}
$singleId = is_string($_GET['single_id'] ?? null) ? $_GET['single_id'] : null;

$items = $repo->listMedia($order, $singleId);

$out = array_map(
    static fn (array $item): array => [
        'id' => $item['id'],
        'type' => $item['type'],
        'url' => '/walltablet/api/media.php?id=' . rawurlencode($item['id']),
    ],
    $items
);

$intervalSeconds = resolveIntervalSeconds($config);

header('Cache-Control: private, max-age=30');
jsonResponse(['items' => $out, 'count' => count($out), 'interval_ms' => $intervalSeconds * 1000]);
