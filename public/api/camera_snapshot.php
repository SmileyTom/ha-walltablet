<?php
declare(strict_types=1);

namespace Walltablet;

require_once __DIR__ . '/../../src/bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    jsonResponse(['error' => 'method_not_allowed'], 405);
}

$id = $_GET['id'] ?? '';
if (!is_string($id) || $id === '') {
    jsonResponse(['error' => 'invalid_id'], 400);
}

$config = new Config();
$gateway = new CameraGateway($config);

if (!$gateway->isKnownCamera($id)) {
    // Deliberately generic, same reasoning as action.php's unknown_button:
    // never confirm/deny anything about what the client sent.
    jsonResponse(['error' => 'unknown_camera'], 404);
}

$client = new HomeAssistantClient($config);
$image = $gateway->fetchResizedSnapshot($id, $client);

if ($image === null) {
    jsonResponse(['error' => 'camera_unavailable'], 502);
}

// Never cache: this is a live image, a stale copy defeats the whole point.
header('Cache-Control: no-store');
header('Content-Type: image/jpeg');
header('Content-Length: ' . strlen($image));
echo $image;
