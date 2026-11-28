<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Thin server-side client for UniFi Protect's local Integrations API —
 * a separate service from Home Assistant, on the local NVR (PROTECT_BASE_URL,
 * e.g. https://192.168.1.1), authenticated with its own API key
 * (PROTECT_API_KEY). Never used by the browser directly, same as
 * HomeAssistantClient.
 *
 * Only what camera_motion's PTZ presets need: jump to a preset slot. The
 * API has no "list presets" endpoint — preset slot numbers/labels are
 * configured by hand in config.php (see camera_motion.cameras.*.ptz),
 * cross-checked once against the UniFi Protect app's own preset list.
 */
final class UnifiProtectClient
{
    private ?string $baseUrl;
    private ?string $apiKey;
    private float $connectTimeout;
    private float $requestTimeout;

    public function __construct(Config $config)
    {
        $this->baseUrl = $config->getProtectBaseUrl();
        $this->apiKey = $config->getProtectApiKey();
        $this->connectTimeout = (float) $config->get('protect_connect_timeout', 2.0);
        $this->requestTimeout = (float) $config->get('protect_request_timeout', 4.0);
    }

    public function isConfigured(): bool
    {
        return $this->baseUrl !== null && $this->apiKey !== null;
    }

    /**
     * Moves a PTZ camera to a preset slot. Returns false (never throws) on
     * any failure — not configured, network error, or the NVR rejecting the
     * slot (e.g. it doesn't exist) — callers surface that as a generic
     * ha_call_failed-style error, same as HomeAssistantClient::callService().
     */
    public function gotoPreset(string $protectCameraId, int $slot): bool
    {
        if (!$this->isConfigured()) {
            return false;
        }

        $ch = curl_init();
        curl_setopt_array($ch, [
            CURLOPT_URL => $this->baseUrl . '/proxy/protect/integration/v1/cameras/'
                . rawurlencode($protectCameraId) . '/ptz/goto/' . $slot,
            CURLOPT_HTTPHEADER => ['X-API-Key: ' . $this->apiKey],
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => '',
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT_MS => (int) ($this->connectTimeout * 1000),
            CURLOPT_TIMEOUT_MS => (int) ($this->requestTimeout * 1000),
            // The NVR is a local-network-only device (private IP, never
            // internet-routed) presenting UniFi's standard self-signed
            // management certificate — there is no CA to verify against.
            // Trust here rests on PROTECT_API_KEY (a bearer secret), not TLS
            // identity, same trust model UniFi's own apps use for it.
            CURLOPT_SSL_VERIFYPEER => false,
            CURLOPT_SSL_VERIFYHOST => false,
        ]);

        curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $error = curl_error($ch);
        curl_close($ch);

        return $error === '' && $httpCode >= 200 && $httpCode < 300;
    }
}
