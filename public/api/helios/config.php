<?php
declare(strict_types=1);

namespace Walltablet;

require_once __DIR__ . '/../../../src/bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    jsonResponse(['error' => 'method_not_allowed'], 405);
}

$config = new Config();
$mapper = new HeliosDataMapper($config);

header('Cache-Control: private, max-age=300');
jsonResponse($mapper->buildViewConfig());
