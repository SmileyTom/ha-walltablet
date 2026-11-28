<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Thin server-side REST client for Home Assistant. Never used by the
 * browser directly — only this PHP process holds the long-lived token.
 * Short timeouts + parallel fetch keep a state.php request fast even
 * when several entities are needed.
 */
final class HomeAssistantClient
{
    private string $baseUrl;
    private string $token;
    private float $connectTimeout;
    private float $requestTimeout;

    public function __construct(Config $config)
    {
        $this->baseUrl = $config->getHaBaseUrl();
        $this->token = $config->getHaToken();
        $this->connectTimeout = (float) $config->get('ha_connect_timeout', 2.0);
        $this->requestTimeout = (float) $config->get('ha_request_timeout', 4.0);
    }

    /**
     * Fetch multiple entity states in parallel.
     *
     * @param string[] $entityIds
     * @return array<string, array{state:string, attributes:array<string,mixed>}|null>
     *         null value = entity unreachable/unknown to HA (network error, 404, ...).
     */
    public function getStates(array $entityIds): array
    {
        $entityIds = array_values(array_unique(array_filter($entityIds)));
        if ($entityIds === []) {
            return [];
        }

        $multi = curl_multi_init();
        $handles = [];

        foreach ($entityIds as $entityId) {
            $ch = curl_init();
            curl_setopt_array($ch, $this->baseCurlOpts('/api/states/' . rawurlencode($entityId)));
            curl_multi_add_handle($multi, $ch);
            $handles[$entityId] = $ch;
        }

        $running = null;
        do {
            $status = curl_multi_exec($multi, $running);
            if ($running) {
                curl_multi_select($multi, 0.2);
            }
        } while ($running && $status === CURLM_OK);

        $result = [];
        foreach ($handles as $entityId => $ch) {
            $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $body = curl_multi_getcontent($ch);
            $error = curl_error($ch);

            if ($error !== '' || $httpCode !== 200 || $body === false || $body === '') {
                $result[$entityId] = null;
            } else {
                $decoded = json_decode($body, true);
                if (!is_array($decoded) || !isset($decoded['state'])) {
                    $result[$entityId] = null;
                } else {
                    $result[$entityId] = [
                        'state' => (string) $decoded['state'],
                        'attributes' => is_array($decoded['attributes'] ?? null) ? $decoded['attributes'] : [],
                    ];
                }
            }

            curl_multi_remove_handle($multi, $ch);
            curl_close($ch);
        }
        curl_multi_close($multi);

        return $result;
    }

    public function getState(string $entityId): ?array
    {
        $states = $this->getStates([$entityId]);
        return $states[$entityId] ?? null;
    }

    /**
     * Call a Home Assistant service. Returns true on success (HTTP 2xx).
     * Never throws on HA-side failure — callers decide how to surface it.
     *
     * Deliberately does NOT inspect the response body to infer whether the
     * target entity was "really" affected: HA's service-call response is
     * the list of entities that changed state within its own short internal
     * wait, and a physically slow device (Wi-Fi/cloud round-trip) can still
     * be empty at that point even though the toggle lands moments later —
     * that produced real false-negative errors on an otherwise-successful
     * switch.wasserspiel toggle. Catching a wrong kind/entity domain pairing
     * (the actual bug class this was trying to guard against) belongs at
     * config-validation time instead — see ActionRegistry::execute().
     *
     * @param array<string,mixed> $data
     */
    public function callService(string $domain, string $service, ?string $entityId, array $data = []): bool
    {
        $payload = $data;
        if ($entityId !== null) {
            $payload['entity_id'] = $entityId;
        }

        $ch = curl_init();
        curl_setopt_array($ch, $this->baseCurlOpts('/api/services/' . rawurlencode($domain) . '/' . rawurlencode($service)));
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload, JSON_THROW_ON_ERROR));

        curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $error = curl_error($ch);
        curl_close($ch);

        return $error === '' && $httpCode >= 200 && $httpCode < 300;
    }

    /**
     * Raw history samples for the given entities in [start, end).
     * Uses minimal_response to keep the payload small — only state +
     * last_changed per sample, no attribute history.
     *
     * @param string[] $entityIds
     * @return array<string, array<int, array{state:string, last_changed:string}>> keyed by entity_id
     */
    public function getHistory(array $entityIds, \DateTimeImmutable $start, \DateTimeImmutable $end): array
    {
        if ($entityIds === []) {
            return [];
        }

        $path = '/api/history/period/' . rawurlencode($start->format(DATE_ATOM))
            . '?filter_entity_id=' . rawurlencode(implode(',', $entityIds))
            . '&end_time=' . rawurlencode($end->format(DATE_ATOM))
            . '&minimal_response=true&no_attributes=true';

        $ch = curl_init();
        curl_setopt_array($ch, $this->baseCurlOpts($path));
        $body = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $error = curl_error($ch);
        curl_close($ch);

        if ($error !== '' || $httpCode !== 200 || !is_string($body)) {
            return [];
        }

        $decoded = json_decode($body, true);
        if (!is_array($decoded)) {
            return [];
        }

        $result = [];
        foreach ($decoded as $series) {
            if (!is_array($series) || !isset($series[0]['entity_id'])) {
                continue;
            }
            $entityId = (string) $series[0]['entity_id'];
            $samples = [];
            foreach ($series as $point) {
                if (isset($point['state'], $point['last_changed']) && is_numeric($point['state'])) {
                    $samples[] = [
                        'state' => (string) $point['state'],
                        'last_changed' => (string) $point['last_changed'],
                    ];
                }
            }
            $result[$entityId] = $samples;
        }

        return $result;
    }

    /**
     * Events for a calendar entity within [start, end) — HA's Calendar API
     * (`/api/calendars/{id}`), distinct from getStates()/getState(): a
     * calendar entity's *state* only ever exposes the single next event, not
     * a range. Returns null on any failure (network/HTTP error) so callers
     * can tell "no events in range" (empty array) apart from "couldn't ask
     * HA at all" — same convention as getStates().
     *
     * @return array<int, array<string,mixed>>|null raw HA event objects
     */
    public function getCalendarEvents(string $entityId, \DateTimeImmutable $start, \DateTimeImmutable $end): ?array
    {
        $path = '/api/calendars/' . rawurlencode($entityId)
            . '?start=' . rawurlencode($start->format(DATE_ATOM))
            . '&end=' . rawurlencode($end->format(DATE_ATOM));

        $ch = curl_init();
        curl_setopt_array($ch, $this->baseCurlOpts($path));
        $body = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $error = curl_error($ch);
        curl_close($ch);

        if ($error !== '' || $httpCode !== 200 || !is_string($body)) {
            return null;
        }

        $decoded = json_decode($body, true);
        return is_array($decoded) ? $decoded : null;
    }

    /**
     * Raw JPEG bytes of a camera's current still image (HA's generic
     * camera_proxy — works for any camera platform, no stream/HLS setup
     * needed). Null on any failure; caller decides how to surface it.
     */
    public function getCameraImage(string $entityId): ?string
    {
        $ch = curl_init();
        curl_setopt_array($ch, $this->baseCurlOpts('/api/camera_proxy/' . rawurlencode($entityId)));
        $body = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $error = curl_error($ch);
        curl_close($ch);

        if ($error !== '' || $httpCode !== 200 || !is_string($body) || $body === '') {
            return null;
        }

        return $body;
    }

    /** @return array<int,mixed> */
    private function baseCurlOpts(string $path): array
    {
        return [
            CURLOPT_URL => $this->baseUrl . $path,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $this->token,
                'Content-Type: application/json',
            ],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT_MS => (int) ($this->connectTimeout * 1000),
            CURLOPT_TIMEOUT_MS => (int) ($this->requestTimeout * 1000),
            CURLOPT_FAILONERROR => false,
        ];
    }
}
