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

// Same local CSRF guard as action.php — see its comment for the reasoning.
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

if (!is_array($body) || !isset($body['camera_id'], $body['slot']) || !is_string($body['camera_id']) || !is_int($body['slot'])) {
    jsonResponse(['error' => 'invalid_request'], 400);
}

$config = new Config();
$gateway = new CameraGateway($config);

if (!$gateway->isKnownCamera($body['camera_id'])) {
    // Same reasoning as action.php's unknown_button: never confirm/deny
    // anything about what the client sent beyond "not on the allowlist".
    jsonResponse(['error' => 'unknown_camera'], 404);
}

$client = new UnifiProtectClient($config);
$result = $gateway->gotoPreset($body['camera_id'], $body['slot'], $client);

if (!$result['ok']) {
    $status = match ($result['error'] ?? '') {
        'unknown_preset' => 404,
        'config_mismatch' => 500, // camera has no ptz.protect_camera_id configured — a server-side bug, not a client one
        'ptz_call_failed' => 502,
        default => 400,
    };
    jsonResponse($result, $status);
}

jsonResponse(['ok' => true]);
