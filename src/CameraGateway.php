<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Fixed allowlist of logical camera IDs -> Home Assistant camera entities,
 * for the motion-triggered snapshot view. The browser only ever sends an
 * opaque camera_motion.cameras key, never a raw entity_id — mirrors
 * ActionRegistry's button_id model.
 *
 * Snapshots are fetched fresh on every request and resized (never disk-
 * cached like BackgroundRepository's slideshow photos): a live camera image
 * is different on every call, so caching it would just serve a stale frame.
 */
final class CameraGateway
{
    /** @var array<string,array<string,mixed>> */
    private array $cameras;
    private int $maxWidth;
    private int $maxHeight;
    private string $nvrSnapshotUrl;

    public function __construct(Config $config)
    {
        $cameraMotion = $config->getArray('camera_motion');
        $this->cameras = is_array($cameraMotion['cameras'] ?? null) ? $cameraMotion['cameras'] : [];
        $this->maxWidth = (int) ($cameraMotion['max_width'] ?? 960);
        $this->maxHeight = (int) ($cameraMotion['max_height'] ?? 540);
        $this->nvrSnapshotUrl = (string) ($cameraMotion['nvr_snapshot_url'] ?? 'http://cameras-archive:3000/snapshot');
    }

    public function isKnownCamera(string $id): bool
    {
        return isset($this->cameras[$id]);
    }

    public function getCameraEntity(string $id): ?string
    {
        $entity = $this->cameras[$id]['camera_entity'] ?? null;
        return is_string($entity) && $entity !== '' ? $entity : null;
    }

    /**
     * NVR channel for cameras that are not in Home Assistant: their still
     * image comes from the cameras-archive service (live substream), see
     * camera_motion.nvr_snapshot_url.
     */
    public function getNvrChannel(string $id): ?int
    {
        $channel = $this->cameras[$id]['nvr_channel'] ?? null;
        return is_int($channel) && $channel >= 0 ? $channel : null;
    }

    /**
     * @return array<int,array{slot:int,label:string}>
     */
    public function listPresets(string $id): array
    {
        $presets = $this->cameras[$id]['ptz']['presets'] ?? null;
        if (!is_array($presets)) {
            return [];
        }
        $out = [];
        foreach ($presets as $slot => $label) {
            $out[] = ['slot' => (int) $slot, 'label' => (string) $label];
        }
        return $out;
    }

    public function isKnownPreset(string $id, int $slot): bool
    {
        return isset($this->cameras[$id]['ptz']['presets'][$slot]);
    }

    private function getProtectCameraId(string $id): ?string
    {
        $value = $this->cameras[$id]['ptz']['protect_camera_id'] ?? null;
        return is_string($value) && $value !== '' ? $value : null;
    }

    /** @return array{ok:bool, error?:string} */
    public function gotoPreset(string $id, int $slot, UnifiProtectClient $client): array
    {
        if (!$this->isKnownPreset($id, $slot)) {
            return ['ok' => false, 'error' => 'unknown_preset'];
        }
        $protectCameraId = $this->getProtectCameraId($id);
        if ($protectCameraId === null) {
            return ['ok' => false, 'error' => 'config_mismatch'];
        }

        $success = $client->gotoPreset($protectCameraId, $slot);
        return $success ? ['ok' => true] : ['ok' => false, 'error' => 'ptz_call_failed'];
    }

    /**
     * Resized JPEG bytes for the given camera, or null on any failure
     * (unknown id, HA unreachable, undecodable image).
     */
    public function fetchResizedSnapshot(string $id, HomeAssistantClient $client): ?string
    {
        $channel = $this->getNvrChannel($id);
        if ($channel !== null) {
            // Already 800x448 from the NVR substream: smaller than max_width/
            // max_height, so no GD round trip needed.
            return $this->fetchNvrSnapshot($channel);
        }

        $entity = $this->getCameraEntity($id);
        if ($entity === null) {
            return null;
        }

        $raw = $client->getCameraImage($entity);
        if ($raw === null) {
            return null;
        }

        return $this->resize($raw) ?? $raw;
    }

    private function fetchNvrSnapshot(int $channel): ?string
    {
        $ch = curl_init();
        curl_setopt_array($ch, [
            CURLOPT_URL => $this->nvrSnapshotUrl . '?channel=' . $channel,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT_MS => 2000,
            // the first image of a session waits for the NVR's next keyframe
            CURLOPT_TIMEOUT_MS => 9000,
        ]);
        $body = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        return ($httpCode === 200 && is_string($body) && str_starts_with($body, "\xFF\xD8")) ? $body : null;
    }

    /**
     * Downscales raw JPEG bytes in-memory. Returns null (caller falls back
     * to the original bytes) if GD is unavailable or decoding fails —
     * serving the full-size snapshot beats serving nothing.
     */
    private function resize(string $rawBytes): ?string
    {
        if (!extension_loaded('gd')) {
            return null;
        }

        // Same headroom as BackgroundRepository::resizeImage() — a decoded
        // 4K truecolor bitmap is ~32MB, comfortably past a default 128MB
        // limit once GD's own working memory is added.
        $previousLimit = ini_set('memory_limit', '512M');

        $src = @imagecreatefromstring($rawBytes);
        if ($src === false) {
            if ($previousLimit !== false) {
                ini_set('memory_limit', $previousLimit);
            }
            return null;
        }

        $width = imagesx($src);
        $height = imagesy($src);
        // Portrait cameras (e.g. one mounted upright) get the same box turned
        // on its side, so they are not squeezed down to max_height.
        [$boxW, $boxH] = $height > $width
            ? [$this->maxHeight, $this->maxWidth]
            : [$this->maxWidth, $this->maxHeight];
        $scale = min(1.0, $boxW / $width, $boxH / $height);
        $targetW = max(1, (int) round($width * $scale));
        $targetH = max(1, (int) round($height * $scale));

        $dst = imagecreatetruecolor($targetW, $targetH);
        imagecopyresampled($dst, $src, 0, 0, 0, 0, $targetW, $targetH, $width, $height);

        ob_start();
        $ok = imagejpeg($dst, null, 82);
        $out = ob_get_clean();

        imagedestroy($src);
        imagedestroy($dst);

        if ($previousLimit !== false) {
            ini_set('memory_limit', $previousLimit);
        }

        return ($ok && is_string($out) && $out !== '') ? $out : null;
    }
}
