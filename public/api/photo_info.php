<?php
declare(strict_types=1);

namespace Walltablet;

require_once __DIR__ . '/../../src/bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    jsonResponse(['error' => 'method_not_allowed'], 405);
}

$id = $_GET['id'] ?? '';
if (!is_string($id) || !preg_match('/^[a-f0-9]{40}$/', $id)) {
    jsonResponse(['error' => 'invalid_id'], 400);
}

$config = new Config();
$repo = new BackgroundRepository($config);

$item = $repo->resolve($id);
if ($item === null) {
    jsonResponse(['error' => 'not_found'], 404);
}

header('Cache-Control: public, max-age=86400, immutable');
jsonResponse($repo->getPhotoInfo($item));
