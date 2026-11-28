<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Translates Home Assistant state into the HA-independent data model the
 * standalone Helios host consumes. The Helios frontend never sees an
 * entity_id, a domain, or a service name — only this neutral shape.
 */
final class HeliosDataMapper
{
    private Config $config;

    public function __construct(Config $config)
    {
        $this->config = $config;
    }

    /** @return array<string,mixed> */
    public function buildViewConfig(): array
    {
        $helios = $this->config->getArray('helios');
        return [
            'location' => [
                // Rounded to ~1m precision — enough for accurate building placement
                // without carrying extra float noise into the response.
                'latitude' => round((float) ($helios['home_latitude'] ?? 0), 6),
                'longitude' => round((float) ($helios['home_longitude'] ?? 0), 6),
            ],
            'timezone' => $helios['timezone'] ?? 'Europe/Berlin',
            'sources' => ['solar', 'grid'],
            'profile' => $helios['profile_default'] ?? 'lite',
            'display' => [
                'auto_rotate' => false,
                'building_cluster_radius_m' => 24,
                'building_color' => 'blue-grey',
            ],
        ];
    }

    /** @return array<string,mixed> */
    public function buildLiveEnergy(HomeAssistantClient $client): array
    {
        $entities = $this->config->getArray('helios')['entities'] ?? [];
        $states = $client->getStates(array_values(array_filter([
            $entities['solar_power'] ?? null,
            isset($entities['grid_net_power'])
                ? $entities['grid_net_power']
                : ($entities['grid_import_power'] ?? null),
            isset($entities['grid_net_power'])
                ? null
                : ($entities['grid_export_power'] ?? null),
        ])));

        $solar = $this->numericState($states[$entities['solar_power'] ?? ''] ?? null);

        // Support a single signed net-power sensor (positive = import, negative = export)
        // as an alternative to separate import/export sensors.
        if (isset($entities['grid_net_power'])) {
            $net = $this->numericState($states[$entities['grid_net_power']] ?? null);
            $gridImport = $net !== null ? max(0.0, $net)  : null;
            $gridExport = $net !== null ? max(0.0, -$net) : null;
        } else {
            $gridImport = $this->numericState($states[$entities['grid_import_power'] ?? ''] ?? null);
            $gridExport = $this->numericState($states[$entities['grid_export_power'] ?? ''] ?? null);
        }

        $stale = $solar === null || $gridImport === null || $gridExport === null;

        return [
            'timestamp' => (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format(DATE_ATOM),
            'power' => [
                'solar_w' => $solar ?? 0,
                'grid_import_w' => $gridImport ?? 0,
                'grid_export_w' => $gridExport ?? 0,
                'battery_w' => null,
                'battery_soc' => null,
                'home_consumption_w' => round(($solar ?? 0) + ($gridImport ?? 0) - ($gridExport ?? 0), 1),
            ],
            'sources' => [],
            'stale' => $stale,
        ];
    }

    /**
     * Normalized, bucketed time series for a period — never the raw HA
     * history payload. 15-minute buckets keep "today" to 96 points.
     *
     * @return array<string,mixed>
     */
    public function buildHistory(HomeAssistantClient $client, string $period): array
    {
        [$start, $end] = $this->resolvePeriod($period);
        $entities = $this->config->getArray('helios')['entities'] ?? [];
        $useNetSensor = isset($entities['grid_net_power']);

        $entityIds = array_values(array_filter([
            $entities['solar_power'] ?? null,
            $useNetSensor
                ? ($entities['grid_net_power'] ?? null)
                : ($entities['grid_import_power'] ?? null),
            $useNetSensor
                ? null
                : ($entities['grid_export_power'] ?? null),
        ]));

        $raw = $client->getHistory($entityIds, $start, $end);

        $bucketSeconds = 15 * 60;
        $buckets = [];

        // Solar: always the same
        $solarId = $entities['solar_power'] ?? null;
        if ($solarId !== null && isset($raw[$solarId])) {
            foreach ($raw[$solarId] as $sample) {
                $ts = strtotime($sample['last_changed']);
                if ($ts === false) {
                    continue;
                }
                $bucketStart = $ts - ($ts % $bucketSeconds);
                $buckets[$bucketStart]['solar_w'][] = (float) $sample['state'];
            }
        }

        if ($useNetSensor) {
            // Single signed sensor: derive import/export per sample
            $netId = $entities['grid_net_power'];
            if (isset($raw[$netId])) {
                foreach ($raw[$netId] as $sample) {
                    $ts = strtotime($sample['last_changed']);
                    if ($ts === false) {
                        continue;
                    }
                    $net = (float) $sample['state'];
                    $bucketStart = $ts - ($ts % $bucketSeconds);
                    $buckets[$bucketStart]['grid_import_w'][] = max(0.0, $net);
                    $buckets[$bucketStart]['grid_export_w'][] = max(0.0, -$net);
                }
            }
        } else {
            foreach (['grid_import_power' => 'grid_import_w', 'grid_export_power' => 'grid_export_w'] as $key => $outKey) {
                $entityId = $entities[$key] ?? null;
                if ($entityId === null || !isset($raw[$entityId])) {
                    continue;
                }
                foreach ($raw[$entityId] as $sample) {
                    $ts = strtotime($sample['last_changed']);
                    if ($ts === false) {
                        continue;
                    }
                    $bucketStart = $ts - ($ts % $bucketSeconds);
                    $buckets[$bucketStart][$outKey][] = (float) $sample['state'];
                }
            }
        }

        ksort($buckets);

        $series = [];
        foreach ($buckets as $bucketStart => $values) {
            $point = ['t' => gmdate('H:i', $bucketStart)];
            foreach (['solar_w', 'grid_import_w', 'grid_export_w'] as $outKey) {
                $point[$outKey] = isset($values[$outKey])
                    ? round(array_sum($values[$outKey]) / count($values[$outKey]), 1)
                    : 0;
            }
            $series[] = $point;
        }

        return [
            'period' => $period,
            'start' => $start->format(DATE_ATOM),
            'end' => $end->format(DATE_ATOM),
            'resolution_minutes' => 15,
            'series' => $series,
        ];
    }

    /** @return array{0:\DateTimeImmutable,1:\DateTimeImmutable} */
    private function resolvePeriod(string $period): array
    {
        $tz = new \DateTimeZone((string) ($this->config->getArray('helios')['timezone'] ?? 'Europe/Berlin'));
        $now = new \DateTimeImmutable('now', $tz);

        return match ($period) {
            'yesterday' => [
                $now->modify('yesterday midnight'),
                $now->modify('today midnight'),
            ],
            default => [
                $now->modify('today midnight'),
                $now,
            ],
        };
    }

    private function numericState(?array $entry): ?float
    {
        if ($entry === null || !is_numeric($entry['state'])) {
            return null;
        }
        return (float) $entry['state'];
    }
}
