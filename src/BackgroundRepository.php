<?php
declare(strict_types=1);

namespace Walltablet;

/**
 * Lists and serves slideshow media from a local directory outside the
 * public webroot. Images are resized to tablet resolution and cached on
 * first request (GD); videos are already small enough to serve as-is.
 * The API never exposes real filenames or paths — only opaque IDs, kept
 * in a small index cache so a 1000+-file directory isn't re-scanned on
 * every request.
 */
final class BackgroundRepository
{
    private string $sourceDir;
    private string $cacheDir;
    private int $maxWidth;
    private int $maxHeight;
    /** @var string[] */
    private array $imageExt;
    /** @var string[] */
    private array $videoExt;
    private string $indexPath;

    public function __construct(Config $config)
    {
        $slideshow = $config->getArray('slideshow');
        $this->sourceDir = rtrim((string) ($slideshow['source_dir'] ?? ''), '/');
        $this->cacheDir = rtrim((string) ($slideshow['cache_dir'] ?? ''), '/');
        $this->maxWidth = (int) ($slideshow['max_width'] ?? 1920);
        $this->maxHeight = (int) ($slideshow['max_height'] ?? 1200);
        $this->imageExt = array_map('strtolower', $slideshow['allowed_image_ext'] ?? ['jpg', 'jpeg', 'png', 'webp']);
        $this->videoExt = array_map('strtolower', $slideshow['allowed_video_ext'] ?? ['mp4']);

        if (!is_dir($this->cacheDir)) {
            mkdir($this->cacheDir, 0775, true);
        }
        $this->indexPath = $this->cacheDir . '/index.json';
    }

    /**
     * @param 'sequential'|'random'|'single' $order
     * @return array<int,array{id:string,type:string}>
     */
    public function listMedia(string $order = 'sequential', ?string $singleId = null): array
    {
        $index = $this->getIndex();

        if ($order === 'single') {
            foreach ($index as $item) {
                if ($item['id'] === $singleId) {
                    return [['id' => $item['id'], 'type' => $item['type']]];
                }
            }
            return [];
        }

        $items = array_map(
            static fn (array $item): array => ['id' => $item['id'], 'type' => $item['type']],
            $index
        );

        if ($order === 'random') {
            shuffle($items);
        }

        return $items;
    }

    /**
     * Resolves an opaque ID back to a real path + type, verified against
     * the index (never trusts client-supplied paths directly).
     *
     * @return array{path:string,type:string,ext:string}|null
     */
    public function resolve(string $id): ?array
    {
        foreach ($this->getIndex() as $item) {
            if ($item['id'] === $id) {
                return $item;
            }
        }
        return null;
    }

    /**
     * Capture date from EXIF, read from the ORIGINAL file — the resized
     * cache copy (servePath) is a fresh imagejpeg() encode and carries no
     * EXIF at all. JPEG-only (the only format PHP's exif reader supports);
     * other formats/videos return null.
     *
     * GPS coordinates are deliberately not exposed here: reverse-geocoding
     * them into a city/country would mean sending photo locations to an
     * external service, which was declined in favor of date-only display.
     *
     * @return array{date:?string, relative:?string}
     */
    public function getPhotoInfo(array $item): array
    {
        $empty = ['date' => null, 'relative' => null];

        if ($item['type'] !== 'image' || !in_array($item['ext'], ['jpg', 'jpeg'], true)) {
            return $empty;
        }
        if (!function_exists('exif_read_data')) {
            return $empty;
        }

        $exif = @exif_read_data($item['path'], 'ANY_TAG', true);
        if (!is_array($exif)) {
            return $empty;
        }

        $date = null;
        $relative = null;
        $raw = $exif['EXIF']['DateTimeOriginal'] ?? $exif['IFD0']['DateTime'] ?? null;
        if (is_string($raw)) {
            $parsed = \DateTimeImmutable::createFromFormat('Y:m:d H:i:s', $raw);
            if ($parsed !== false) {
                $date = $parsed->format('d.m.Y');
                $relative = $this->formatRelativeGerman($parsed);
            }
        }

        return ['date' => $date, 'relative' => $relative];
    }

    /**
     * Coarse, German relative-time phrase ("vor 3 Jahren und 2 Monaten"):
     * years+months once the photo is a year or older, else months+days.
     * Cached for a day alongside the rest of getPhotoInfo() (see
     * public/api/photo_info.php) — harmless, since the coarsest unit here
     * (months) makes a day of staleness imperceptible.
     */
    private function formatRelativeGerman(\DateTimeImmutable $takenAt): ?string
    {
        $now = new \DateTimeImmutable('now');
        if ($takenAt > $now) {
            return null; // future-dated EXIF (camera clock was wrong) — nothing sensible to say
        }

        $diff = $takenAt->diff($now);

        if ($diff->y >= 1) {
            $phrase = $this->germanUnit($diff->y, 'einem Jahr', 'Jahren');
            if ($diff->m > 0) {
                $phrase .= ' und ' . $this->germanUnit($diff->m, 'einem Monat', 'Monaten');
            }
            return "vor {$phrase}";
        }

        if ($diff->m >= 1) {
            $phrase = $this->germanUnit($diff->m, 'einem Monat', 'Monaten');
            if ($diff->d > 0) {
                $phrase .= ' und ' . $this->germanUnit($diff->d, 'einem Tag', 'Tagen');
            }
            return "vor {$phrase}";
        }

        if ($diff->d >= 1) {
            return 'vor ' . $this->germanUnit($diff->d, 'einem Tag', 'Tagen');
        }

        return 'heute';
    }

    /** $n is always >= 1 at call sites above. */
    private function germanUnit(int $n, string $singularDativePhrase, string $pluralWord): string
    {
        return $n === 1 ? $singularDativePhrase : "{$n} {$pluralWord}";
    }

    /**
     * Returns the path to serve for an already-resolved item: a resized +
     * cached JPEG for images, or the original file for videos (and for
     * images when GD is unavailable).
     */
    public function servePath(array $item): string
    {
        if ($item['type'] === 'video' || !extension_loaded('gd')) {
            return $item['path'];
        }
        return $this->getOrCreateResizedVariant($item['path']);
    }

    private function getOrCreateResizedVariant(string $sourcePath): string
    {
        $mtime = (int) filemtime($sourcePath);
        // '|orient1' busts every previously-cached variant the first time this
        // deploys — those were resized without EXIF-orientation correction
        // and would otherwise keep being served as-is from cache forever.
        $cacheKey = sha1($sourcePath . '|' . $mtime . '|' . $this->maxWidth . 'x' . $this->maxHeight . '|orient1');
        $cachePath = $this->cacheDir . '/' . $cacheKey . '.jpg';

        if (is_file($cachePath)) {
            return $cachePath;
        }

        $resized = $this->resizeImage($sourcePath, $cachePath);
        return $resized ? $cachePath : $sourcePath;
    }

    /**
     * Physically rotates/flips the decoded bitmap to match what the camera
     * intended, per the EXIF Orientation tag. Necessary because imagejpeg()
     * writes no EXIF at all — a viewer given the resized cache file has no
     * orientation tag left to auto-correct from, unlike the original (which
     * e.g. WallPanel served as-is and browsers auto-rotated on their own).
     *
     * @param \GdImage $src
     * @return \GdImage
     */
    private function applyExifOrientation(\GdImage $src, string $sourcePath)
    {
        if (!function_exists('exif_read_data')) {
            return $src;
        }
        $exif = @exif_read_data($sourcePath, 'IFD0', true);
        $orientation = $exif['IFD0']['Orientation'] ?? null;
        if (!is_numeric($orientation)) {
            return $src;
        }

        switch ((int) $orientation) {
            case 2:
                imageflip($src, IMG_FLIP_HORIZONTAL);
                break;
            case 3:
                $src = imagerotate($src, 180, 0) ?: $src;
                break;
            case 4:
                imageflip($src, IMG_FLIP_VERTICAL);
                break;
            case 5:
                imageflip($src, IMG_FLIP_VERTICAL);
                $src = imagerotate($src, -90, 0) ?: $src;
                break;
            case 6:
                $src = imagerotate($src, -90, 0) ?: $src;
                break;
            case 7:
                imageflip($src, IMG_FLIP_HORIZONTAL);
                $src = imagerotate($src, -90, 0) ?: $src;
                break;
            case 8:
                $src = imagerotate($src, 90, 0) ?: $src;
                break;
            default:
                // 1 (normal) or an unrecognized value — nothing to do.
        }

        return $src;
    }

    private function resizeImage(string $sourcePath, string $destPath): bool
    {
        $info = @getimagesize($sourcePath);
        if ($info === false) {
            return false;
        }
        [$width, $height, $type] = $info;

        // A decoded truecolor bitmap needs roughly width*height*4 bytes before any
        // resizing happens — a 24MP photo alone is ~150MB, well past PHP's default
        // 128MB memory_limit. This only raises the ceiling for this one-time,
        // cache-building resize (never the hot request path), not the whole app.
        $previousLimit = ini_set('memory_limit', '512M');

        $src = match ($type) {
            IMAGETYPE_JPEG => @imagecreatefromjpeg($sourcePath),
            IMAGETYPE_PNG => @imagecreatefrompng($sourcePath),
            IMAGETYPE_WEBP => function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($sourcePath) : false,
            default => false,
        };
        if ($src === false || $src === null) {
            return false;
        }

        if ($type === IMAGETYPE_JPEG) {
            $src = $this->applyExifOrientation($src, $sourcePath);
        }
        // Re-read from the (possibly rotated) image, not the pre-rotation
        // getimagesize() values — a 90°/270° correction swaps width/height.
        $width = imagesx($src);
        $height = imagesy($src);

        $scale = min(1.0, $this->maxWidth / $width, $this->maxHeight / $height);
        $targetW = max(1, (int) round($width * $scale));
        $targetH = max(1, (int) round($height * $scale));

        $dst = imagecreatetruecolor($targetW, $targetH);
        imagecopyresampled($dst, $src, 0, 0, 0, 0, $targetW, $targetH, $width, $height);

        $tmp = $destPath . '.tmp';
        $ok = imagejpeg($dst, $tmp, 82);
        imagedestroy($src);
        imagedestroy($dst);

        if ($ok) {
            rename($tmp, $destPath);
        }

        if ($previousLimit !== false) {
            ini_set('memory_limit', $previousLimit);
        }

        return $ok;
    }

    /** @return array<int,array{id:string,type:string,path:string,ext:string,mtime:int}> */
    private function getIndex(): array
    {
        $needsRebuild = true;
        if (is_file($this->indexPath) && is_dir($this->sourceDir)) {
            $indexMtime = (int) filemtime($this->indexPath);
            $sourceMtime = (int) filemtime($this->sourceDir);
            $indexAge = time() - $indexMtime;
            // Rebuild if a file was added/removed (dir mtime changed) or the index is
            // simply old (catches mtime-preserving edits like a replaced photo).
            $needsRebuild = $sourceMtime > $indexMtime || $indexAge > 600;
        }

        if (!$needsRebuild) {
            $raw = file_get_contents($this->indexPath);
            $decoded = $raw !== false ? json_decode($raw, true) : null;
            if (is_array($decoded)) {
                return $decoded;
            }
        }

        return $this->rebuildIndex();
    }

    /** @return array<int,array{id:string,type:string,path:string,ext:string,mtime:int}> */
    private function rebuildIndex(): array
    {
        $items = [];
        if (is_dir($this->sourceDir)) {
            $iterator = new \DirectoryIterator($this->sourceDir);
            foreach ($iterator as $file) {
                if (!$file->isFile()) {
                    continue;
                }
                $ext = strtolower($file->getExtension());
                $type = in_array($ext, $this->imageExt, true)
                    ? 'image'
                    : (in_array($ext, $this->videoExt, true) ? 'video' : null);
                if ($type === null) {
                    continue;
                }
                $realPath = $file->getRealPath();
                if ($realPath === false) {
                    continue;
                }
                $items[] = [
                    'id' => sha1($realPath),
                    'type' => $type,
                    'path' => $realPath,
                    'ext' => $ext,
                    'mtime' => $file->getMTime(),
                ];
            }
        }

        // Stable order (filename) so 'sequential' listing is deterministic across rebuilds.
        usort($items, static fn (array $a, array $b): int => strcmp($a['path'], $b['path']));

        $tmp = $this->indexPath . '.tmp';
        if (file_put_contents($tmp, (string) json_encode($items)) !== false) {
            rename($tmp, $this->indexPath);
        }

        return $items;
    }
}
