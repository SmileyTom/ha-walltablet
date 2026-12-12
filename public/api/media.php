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

// bg: how the area a photo leaves free is filled (BackgroundRepository::FILL_MODES).
// Part of the URL so the long-lived browser cache keeps the variants apart.
$fill = is_string($_GET['bg'] ?? null) && in_array($_GET['bg'], BackgroundRepository::FILL_MODES, true)
    ? $_GET['bg']
    : BackgroundRepository::FILL_BLACK;

$path = $repo->servePath($item, $fill);
if (!is_file($path)) {
    jsonResponse(['error' => 'not_found'], 404);
}

$mime = match ($item['type']) {
    'video' => 'video/mp4',
    default => match (strtolower((string) pathinfo($path, PATHINFO_EXTENSION))) {
        'png' => 'image/png',
        'webp' => 'image/webp',
        default => 'image/jpeg',
    },
};

$size = filesize($path);
$mtime = filemtime($path);
$etag = '"' . sha1($path . '|' . $mtime . '|' . $size) . '"';

header('Cache-Control: public, max-age=86400, immutable');
header('ETag: ' . $etag);
header('Content-Type: ' . $mime);

$ifNoneMatch = $_SERVER['HTTP_IF_NONE_MATCH'] ?? '';
if (trim($ifNoneMatch) === $etag) {
    http_response_code(304);
    exit;
}

$start = 0;
$end = $size - 1;
$statusCode = 200;

$range = $_SERVER['HTTP_RANGE'] ?? '';
if ($range !== '' && preg_match('/bytes=(\d*)-(\d*)/', $range, $m)) {
    $start = $m[1] === '' ? 0 : (int) $m[1];
    $end = $m[2] === '' ? $size - 1 : (int) $m[2];
    $end = min($end, $size - 1);
    if ($start > $end) {
        header('Content-Range: bytes */' . $size);
        http_response_code(416);
        exit;
    }
    $statusCode = 206;
}

http_response_code($statusCode);
header('Accept-Ranges: bytes');
header('Content-Length: ' . ($end - $start + 1));
if ($statusCode === 206) {
    header('Content-Range: bytes ' . $start . '-' . $end . '/' . $size);
}

$fh = fopen($path, 'rb');
if ($fh === false) {
    jsonResponse(['error' => 'read_failed'], 500);
}
fseek($fh, $start);
$remaining = $end - $start + 1;
while ($remaining > 0 && !feof($fh)) {
    $chunk = fread($fh, min(1024 * 256, $remaining));
    if ($chunk === false) {
        break;
    }
    echo $chunk;
    $remaining -= strlen($chunk);
}
fclose($fh);
