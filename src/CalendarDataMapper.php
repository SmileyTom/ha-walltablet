<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Merges the configured calendar sources (a local, HA-only calendar used
 * exclusively for trash-collection dates, and a remote Google calendar for
 * everything else) into one HA-independent, sorted event list for the
 * dashboard chip. The client never sees an entity_id — only the normalized
 * shape below. `show_location` is enforced here, server-side, so a
 * misconfigured/edited calendar event can never leak a location for a
 * source that's configured not to show one.
 */
final class CalendarDataMapper
{
    private Config $config;

    public function __construct(Config $config)
    {
        $this->config = $config;
    }

    /** @return array<string,mixed> */
    public function buildUpcoming(HomeAssistantClient $client): array
    {
        $calendars = $this->config->getArray('calendars');
        $sources = is_array($calendars['sources'] ?? null) ? $calendars['sources'] : [];
        $tz = $this->resolveTimezone($calendars);
        [$start, $end] = $this->resolveWindow($calendars, $tz);

        $events = [];
        $anyFailure = false;

        foreach ($sources as $sourceKey => $sourceConfig) {
            if (!is_array($sourceConfig)) {
                continue;
            }
            $entityId = (string) ($sourceConfig['entity'] ?? '');
            if ($entityId === '') {
                continue;
            }
            $raw = $client->getCalendarEvents($entityId, $start, $end);
            if ($raw === null) {
                // This source's HA call failed — degrade to "missing", not
                // "empty": buildUpcoming()'s stale flag tells the endpoint to
                // prefer a last-known-good snapshot over a half-empty chip.
                $anyFailure = true;
                continue;
            }
            foreach ($this->normalizeEvents($raw, (string) $sourceKey, $sourceConfig, $tz) as $event) {
                $events[] = $event;
            }
        }

        usort($events, static fn (array $a, array $b): int => strtotime($a['start']) <=> strtotime($b['start']));

        return [
            'window' => ['start' => $start->format(DATE_ATOM), 'end' => $end->format(DATE_ATOM)],
            'events' => $events,
            'display' => [
                'rotation_seconds' => max(1, (int) ($calendars['chip_rotation_seconds'] ?? 5)),
                'max_chars' => max(10, (int) ($calendars['chip_max_chars'] ?? 42)),
            ],
            'stale' => $anyFailure,
        ];
    }

    /**
     * Pure normalization — HA's raw /api/calendars/{id} event shape in,
     * client-facing shape out. No network access, so this is the piece
     * covered by tests/run.php (via Reflection, like StateBuilder's
     * buildSensor()/buildCameras()).
     *
     * @param array<int,array<string,mixed>> $rawEvents
     * @param array<string,mixed> $sourceConfig
     * @return array<int,array<string,mixed>>
     */
    private function normalizeEvents(array $rawEvents, string $sourceKey, array $sourceConfig, \DateTimeZone $tz): array
    {
        $showLocation = (bool) ($sourceConfig['show_location'] ?? false);
        $label = (string) ($sourceConfig['label'] ?? $sourceKey);
        $icon = (string) ($sourceConfig['icon'] ?? '📅');
        $defaultColor = (string) ($sourceConfig['accent_color'] ?? '#4fb3ff');
        $categories = is_array($sourceConfig['categories'] ?? null) ? $sourceConfig['categories'] : [];

        $out = [];
        foreach ($rawEvents as $raw) {
            if (!is_array($raw)) {
                continue;
            }
            $startInfo = is_array($raw['start'] ?? null) ? $raw['start'] : [];
            $endInfo = is_array($raw['end'] ?? null) ? $raw['end'] : [];
            // HA (like the underlying iCal format) marks an all-day event by
            // giving start/end a bare "date" instead of a "dateTime" — the
            // trash-collection calendar is all-day-only, Google events are not.
            $allDay = isset($startInfo['date']) && !isset($startInfo['dateTime']);

            if ($allDay) {
                $start = (new \DateTimeImmutable((string) $startInfo['date'], $tz))->format(DATE_ATOM);
                $end = isset($endInfo['date'])
                    ? (new \DateTimeImmutable((string) $endInfo['date'], $tz))->format(DATE_ATOM)
                    : null;
            } else {
                $start = isset($startInfo['dateTime']) ? (string) $startInfo['dateTime'] : null;
                $end = isset($endInfo['dateTime']) ? (string) $endInfo['dateTime'] : null;
            }
            if ($start === null) {
                continue; // malformed event — skip it rather than break the whole chip
            }

            $location = null;
            if ($showLocation) {
                $rawLocation = trim((string) ($raw['location'] ?? ''));
                $location = $rawLocation !== '' ? $rawLocation : null;
            }

            $summary = (string) ($raw['summary'] ?? '');
            $color = $this->resolveColor($summary, $categories, $defaultColor);

            $out[] = [
                'uid' => (string) ($raw['uid'] ?? ($sourceKey . '_' . $start)),
                'source' => $sourceKey,
                'label' => $label,
                'icon' => $icon,
                'color' => $color,
                'summary' => $summary,
                'all_day' => $allDay,
                'start' => $start,
                'end' => $end,
                'location' => $location,
            ];
        }
        return $out;
    }

    /**
     * First category with a keyword appearing (case-insensitively) in the
     * event title wins, e.g. "categories" => ['biomuell' => ['keywords' =>
     * ['biomüll', 'bioabfall'], 'color' => '#1b5e20']] matches both
     * "Biomüll" and "Bioabfall, wöchentlich" — lets one calendar (the trash
     * calendar has all four collection types in one HA entity) still get a
     * distinct color per event instead of one color for the whole source.
     * Several keywords per category because municipal waste calendars don't
     * agree on wording (Biomüll/Bioabfall/Biotonne, Restmüll/Restabfall,
     * Wertstoff/Gelbe Tonne/Gelber Sack, Papier/Altpapier, ...). Falls back
     * to the source's accent_color for anything that matches no keyword
     * (config gap, unexpected/new bin type, ...).
     *
     * @param array<string,mixed> $categories
     */
    private function resolveColor(string $summary, array $categories, string $defaultColor): string
    {
        $summaryLower = mb_strtolower($summary);
        foreach ($categories as $categoryConfig) {
            if (!is_array($categoryConfig)) {
                continue;
            }
            $keywords = is_array($categoryConfig['keywords'] ?? null) ? $categoryConfig['keywords'] : [];
            foreach ($keywords as $keyword) {
                $keyword = mb_strtolower((string) $keyword);
                if ($keyword !== '' && str_contains($summaryLower, $keyword)) {
                    return (string) ($categoryConfig['color'] ?? $defaultColor);
                }
            }
        }
        return $defaultColor;
    }

    /** @param array<string,mixed> $calendars */
    private function resolveTimezone(array $calendars): \DateTimeZone
    {
        $tzName = (string) ($calendars['timezone'] ?? $this->config->getArray('helios')['timezone'] ?? 'Europe/Berlin');
        return new \DateTimeZone($tzName);
    }

    /**
     * @param array<string,mixed> $calendars
     * @return array{0:\DateTimeImmutable,1:\DateTimeImmutable}
     */
    private function resolveWindow(array $calendars, \DateTimeZone $tz): array
    {
        // window_days=2 means "today + the next 2 days" — a 3-day window,
        // not 2. window_days=0 would mean "today only".
        $windowDays = max(0, (int) ($calendars['window_days'] ?? 2));
        $now = new \DateTimeImmutable('now', $tz);
        $start = $now->modify('today midnight');
        $end = $start->modify('+' . ($windowDays + 1) . ' days');
        return [$start, $end];
    }
}
