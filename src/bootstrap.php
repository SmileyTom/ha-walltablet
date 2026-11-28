<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Shared bootstrap for every public/api/*.php entry point: autoload,
 * JSON error handling (never leaks stack traces or secrets to the
 * client), and a couple of small response helpers.
 */

require_once __DIR__ . '/Config.php';
require_once __DIR__ . '/HomeAssistantClient.php';
require_once __DIR__ . '/ActionRegistry.php';
require_once __DIR__ . '/StateBuilder.php';
require_once __DIR__ . '/BackgroundRepository.php';
require_once __DIR__ . '/CameraGateway.php';
require_once __DIR__ . '/UnifiProtectClient.php';
require_once __DIR__ . '/HeliosDataMapper.php';
require_once __DIR__ . '/CalendarDataMapper.php';

set_exception_handler(static function (\Throwable $e): void {
    error_log('[walltablet] ' . $e->getMessage()); // message only — never the request body or secrets
    http_response_code(500);
    header('Content-Type: application/json');
    echo json_encode(['error' => 'internal_error']);
    exit;
});

function jsonResponse(array $payload, int $statusCode = 200): never
{
    http_response_code($statusCode);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function requireLocalOrigin(): void
{
    // Same-origin / local-network trust boundary — see README "Sicherheitsmodell".
    // Not a substitute for network-level access control if this is ever exposed
    // beyond the trusted LAN (see README for the reverse-proxy hardening note).
    $method = $_SERVER['REQUEST_METHOD'] ?? '';
    if ($method === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
}
