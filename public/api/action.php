<?php
declare(strict_types=1);

namespace Walltablet;

require_once __DIR__ . '/../../src/bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    jsonResponse(['error' => 'method_not_allowed'], 405);
}

$contentType = $_SERVER['CONTENT_TYPE'] ?? '';
if (!str_contains($contentType, 'application/json')) {
    jsonResponse(['error' => 'unsupported_content_type'], 415);
}

// Local CSRF guard: this app is only meant to be reachable from the trusted
// LAN and driven by its own same-origin frontend (see README "Sicherheitsmodell").
// A cross-site page embedding/POSTing to this endpoint would send an Origin
// header that doesn't match our own Host — reject that. Same-origin fetch()
// calls (and REST clients with no Origin header, e.g. curl during testing)
// pass through.
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '') {
    $requestHost = (string) parse_url('http://' . ($_SERVER['HTTP_HOST'] ?? ''), PHP_URL_HOST);
    $originHost = (string) parse_url($origin, PHP_URL_HOST);
    if ($originHost === '' || $originHost !== $requestHost) {
        jsonResponse(['error' => 'origin_rejected'], 403);
    }
}

$raw = file_get_contents('php://input');
$body = $raw !== false ? json_decode($raw, true) : null;

if (!is_array($body) || !isset($body['button_id']) || !is_string($body['button_id'])) {
    jsonResponse(['error' => 'invalid_request'], 400);
}

$buttonId = $body['button_id'];

$config = new Config();
$actions = new ActionRegistry($config, __DIR__ . '/../../cache/state');

if (!$actions->isKnownButton($buttonId)) {
    // Deliberately generic: never echoes back what the client sent as an
    // entity_id/domain/service — the allowlist is the only valid vocabulary.
    jsonResponse(['error' => 'unknown_button'], 404);
}

$client = new HomeAssistantClient($config);
$result = $actions->execute($buttonId, $client);

if (!$result['ok']) {
    $status = match ($result['error'] ?? '') {
        'too_fast' => 429,
        'ha_call_failed' => 502,
        'config_mismatch' => 500, // wrong kind/entity domain pairing in config.php — a server-side bug, not a client one
        default => 400,
    };
    jsonResponse($result, $status);
}

jsonResponse(['ok' => true]);
