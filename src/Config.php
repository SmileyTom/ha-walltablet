<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Loads config/config.php (non-secret tunables + entity map) and reads
 * secrets exclusively from environment variables. Never echoes secret
 * values; getHaToken()/getHaBaseUrl() are the only accessors for them and
 * callers must not log or expose their return values to the client.
 */
final class Config
{
    /** @var array<string,mixed> */
    private array $data;

    public function __construct(?string $configFile = null)
    {
        $configFile ??= __DIR__ . '/../config/config.php';
        if (!is_file($configFile)) {
            throw new \RuntimeException('config.php fehlt. Bitte config.example.php nach config.php kopieren.');
        }
        /** @var array<string,mixed> $data */
        $data = require $configFile;
        $this->data = $data;
    }

    public function getHaBaseUrl(): string
    {
        $url = getenv('HA_BASE_URL');
        if ($url === false || $url === '') {
            throw new \RuntimeException('HA_BASE_URL ist nicht gesetzt.');
        }
        return rtrim($url, '/');
    }

    public function getHaToken(): string
    {
        $token = getenv('HA_TOKEN');
        if ($token === false || $token === '') {
            throw new \RuntimeException('HA_TOKEN ist nicht gesetzt.');
        }
        return $token;
    }

    /**
     * UniFi Protect (PTZ presets) — a separate local service from Home
     * Assistant, with its own API key. Optional: unlike HA, most of the app
     * works fine without it (only camera_motion.cameras.*.ptz needs it), so
     * these return null rather than throwing when unset.
     */
    public function getProtectBaseUrl(): ?string
    {
        $url = getenv('PROTECT_BASE_URL');
        return $url === false || $url === '' ? null : rtrim($url, '/');
    }

    public function getProtectApiKey(): ?string
    {
        $key = getenv('PROTECT_API_KEY');
        return $key === false || $key === '' ? null : $key;
    }

    public function get(string $key, mixed $default = null): mixed
    {
        return $this->data[$key] ?? $default;
    }

    /** @return array<string,mixed> */
    public function getArray(string $key): array
    {
        $value = $this->data[$key] ?? [];
        return is_array($value) ? $value : [];
    }
}
