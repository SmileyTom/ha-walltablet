<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Fixed allowlist of logical button IDs -> Home Assistant actions.
 *
 * The browser only ever sends a button_id string. It has no way to name an
 * entity_id, domain, or service — every possible action is pre-declared in
 * config.php's 'buttons' map and resolved here. Unknown IDs are rejected
 * before any Home Assistant call is made.
 */
final class ActionRegistry
{
    /**
     * Expected entity-id domain per button kind. Checked before any Home
     * Assistant call — catches a config authoring mistake (e.g. a switch.*
     * entity declared with kind 'input_boolean_toggle') deterministically,
     * rather than trying to infer it from HA's service-call response, which
     * is unreliable: HA returns the entities that changed within its own
     * short internal wait, and a physically slow device (Wi-Fi/cloud
     * round-trip) can still show up empty even though the toggle lands
     * moments later — that produced real false-negative errors on an
     * otherwise-successful switch.wasserspiel toggle.
     */
    private const KIND_DOMAIN = [
        'automation_trigger' => 'automation',
        'light_toggle' => 'light',
        'switch_toggle' => 'switch',
        'input_boolean_toggle' => 'input_boolean',
    ];

    /**
     * Reserved button_id for the always-visible eye icon (see index.html /
     * app.js) that toggles control_entities.buttons_visible directly from
     * the tablet. Deliberately not a config.php 'buttons' entry — those all
     * render inside the collapsible category-grouped menu, which is exactly
     * what this control must stay independent of (it has to still work while
     * buttons_visible is off, i.e. while that menu is hidden).
     */
    public const VISIBILITY_TOGGLE_ID = '_buttons_visible_toggle';

    /**
     * Reserved button_id for the power chip (see index.html /app.js) that
     * flips control_entities.mode between 'slideshow' and 'helios'. Also
     * not a config.php 'buttons' entry — this drives an input_select, not
     * a toggleable domain, so it needs its own read-then-write logic.
     */
    public const MODE_TOGGLE_ID = '_mode_toggle';

    /** @var array<string,array<string,mixed>> */
    private array $buttons;
    /** @var array<string,string> */
    private array $controlEntities;
    private string $lockDir;
    private float $minIntervalSeconds;

    public function __construct(Config $config, string $lockDir, float $minIntervalSeconds = 1.5)
    {
        $this->buttons = $config->getArray('buttons');
        $this->controlEntities = $config->getArray('control_entities');
        $this->lockDir = $lockDir;
        $this->minIntervalSeconds = $minIntervalSeconds;
        if (!is_dir($this->lockDir)) {
            mkdir($this->lockDir, 0775, true);
        }
    }

    public function isKnownButton(string $buttonId): bool
    {
        return isset($this->buttons[$buttonId])
            || $buttonId === self::VISIBILITY_TOGGLE_ID
            || $buttonId === self::MODE_TOGGLE_ID;
    }

    /**
     * @return array{ok:bool, error?:string, retry_after?:float}
     */
    public function execute(string $buttonId, HomeAssistantClient $client): array
    {
        if (!$this->isKnownButton($buttonId)) {
            return ['ok' => false, 'error' => 'unknown_button'];
        }

        $debounce = $this->checkAndMarkDebounce($buttonId);
        if (!$debounce['ok']) {
            return $debounce;
        }

        if ($buttonId === self::VISIBILITY_TOGGLE_ID) {
            return $this->executeVisibilityToggle($client);
        }
        if ($buttonId === self::MODE_TOGGLE_ID) {
            return $this->executeModeToggle($client);
        }

        $button = $this->buttons[$buttonId];
        $kind = (string) ($button['kind'] ?? '');
        $entity = (string) ($button['entity'] ?? '');

        $expectedDomain = self::KIND_DOMAIN[$kind] ?? null;
        if ($expectedDomain === null || !str_starts_with($entity, $expectedDomain . '.')) {
            return ['ok' => false, 'error' => 'config_mismatch'];
        }

        $success = match ($kind) {
            'automation_trigger' => $client->callService('automation', 'trigger', $entity),
            'light_toggle' => $client->callService('light', 'toggle', $entity),
            'switch_toggle' => $client->callService('switch', 'toggle', $entity),
            'input_boolean_toggle' => $client->callService('input_boolean', 'toggle', $entity),
            default => false,
        };

        if (!$success) {
            return ['ok' => false, 'error' => 'ha_call_failed'];
        }

        return ['ok' => true];
    }

    /** @return array{ok:bool, error?:string} */
    private function executeVisibilityToggle(HomeAssistantClient $client): array
    {
        $entity = (string) ($this->controlEntities['buttons_visible'] ?? '');
        if (!str_starts_with($entity, 'input_boolean.')) {
            return ['ok' => false, 'error' => 'config_mismatch'];
        }

        $success = $client->callService('input_boolean', 'toggle', $entity);
        return $success ? ['ok' => true] : ['ok' => false, 'error' => 'ha_call_failed'];
    }

    /** @return array{ok:bool, error?:string} */
    private function executeModeToggle(HomeAssistantClient $client): array
    {
        $entity = (string) ($this->controlEntities['mode'] ?? '');
        if (!str_starts_with($entity, 'input_select.')) {
            return ['ok' => false, 'error' => 'config_mismatch'];
        }

        $current = $client->getState($entity);
        $target = $this->resolveModeToggleTarget((string) ($current['state'] ?? ''));

        $success = $client->callService('input_select', 'select_option', $entity, ['option' => $target]);
        return $success ? ['ok' => true] : ['ok' => false, 'error' => 'ha_call_failed'];
    }

    /**
     * Pure decision logic, kept separate from the HA call so it's directly
     * testable: slideshow <-> helios is the toggle the power chip drives;
     * any other current mode (dashboard/message/blank, or unreadable state)
     * falls back to slideshow — the ordinary ambient view — rather than
     * leaving the tablet in whatever it was.
     */
    private function resolveModeToggleTarget(string $currentMode): string
    {
        return $currentMode === 'slideshow' ? 'helios' : 'slideshow';
    }

    /**
     * Server-side double-tap guard: rejects a repeat call for the same
     * button within minIntervalSeconds, independent of anything the
     * client does. Uses an exclusive-lock timestamp file so concurrent
     * requests can't both pass the check (TOCTOU-safe).
     *
     * @return array{ok:bool, error?:string, retry_after?:float}
     */
    private function checkAndMarkDebounce(string $buttonId): array
    {
        $safeName = preg_replace('/[^a-z0-9_]/', '_', $buttonId);
        $path = $this->lockDir . '/debounce_' . $safeName . '.lock';

        $fh = fopen($path, 'c+');
        if ($fh === false) {
            // Fail open: don't block real button presses over a filesystem hiccup.
            return ['ok' => true];
        }

        flock($fh, LOCK_EX);
        $last = (float) fread($fh, 64);
        $now = microtime(true);
        $elapsed = $now - $last;

        if ($last > 0 && $elapsed < $this->minIntervalSeconds) {
            flock($fh, LOCK_UN);
            fclose($fh);
            return [
                'ok' => false,
                'error' => 'too_fast',
                'retry_after' => round($this->minIntervalSeconds - $elapsed, 2),
            ];
        }

        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, (string) $now);
        fflush($fh);
        flock($fh, LOCK_UN);
        fclose($fh);

        return ['ok' => true];
    }

    /** @return array<int,array{id:string,label:string,confirm:bool,kind:string,category:string}> */
    public function listButtons(): array
    {
        $out = [];
        foreach ($this->buttons as $id => $button) {
            $out[] = [
                'id' => $id,
                'label' => (string) ($button['label'] ?? $id),
                'confirm' => (bool) ($button['confirm'] ?? false),
                'kind' => (string) ($button['kind'] ?? ''),
                'category' => (string) ($button['category'] ?? ''),
            ];
        }
        return $out;
    }

    public function getButtonEntity(string $buttonId): ?string
    {
        return isset($this->buttons[$buttonId]) ? (string) $this->buttons[$buttonId]['entity'] : null;
    }
}
