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

    /** How the area a photo leaves free on the tablet is filled. */
    public const FILL_BLACK = 'black';
    public const FILL_BLUR = 'blur';
    public const FILL_AVERAGE = 'average';
    public const FILL_MODES = [self::FILL_BLACK, self::FILL_BLUR, self::FILL_AVERAGE];

    /**
     * Maps what the HA helper (or config.php) says to a fill mode. Accepts
     * the German option names of input_select.walltablet_image_background
     * as well as the internal ones; anything else gives $fallback.
     */
    public static function normalizeFillMode(?string $value, string $fallback = self::FILL_BLACK): string
    {
        $map = [
            'black' => self::FILL_BLACK, 'schwarz' => self::FILL_BLACK,
            'blur' => self::FILL_BLUR, 'unscharf' => self::FILL_BLUR,
            'average' => self::FILL_AVERAGE, 'durchschnittsfarbe' => self::FILL_AVERAGE,
        ];
        $key = strtolower(trim((string) $value));
        return $map[$key] ?? ($map[strtolower($fallback)] ?? self::FILL_BLACK);
    }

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
     *
     * With a fill mode other than black, a photo that does not have the
     * tablet's shape comes back as a full max_width x max_height picture:
     * the photo in the middle, the rest filled in on the server. The tablet
     * still shows one plain image, so the fill costs it nothing.
     */
    public function servePath(array $item, string $fillMode = self::FILL_BLACK): string
    {
        if ($item['type'] === 'video' || !extension_loaded('gd')) {
            return $item['path'];
        }
        $fillMode = self::normalizeFillMode($fillMode);
        if ($fillMode !== self::FILL_BLACK) {
            $filled = $this->getOrCreateResizedVariant($item['path'], $fillMode);
            if ($filled !== null) {
                return $filled;
            }
        }
        return $this->getOrCreateResizedVariant($item['path'], self::FILL_BLACK) ?? $item['path'];
    }

    /** Null: no such variant (nothing to fill, or the picture could not be read). */
    private function getOrCreateResizedVariant(string $sourcePath, string $fillMode): ?string
    {
        $mtime = (int) filemtime($sourcePath);
        // '|orient1' busts every previously-cached variant the first time this
        // deploys — those were resized without EXIF-orientation correction
        // and would otherwise keep being served as-is from cache forever.
        // The black variant keeps its old key, so it is not rebuilt.
        $key = $sourcePath . '|' . $mtime . '|' . $this->maxWidth . 'x' . $this->maxHeight . '|orient1';
        if ($fillMode !== self::FILL_BLACK) {
            $key .= '|fill-' . $fillMode . '1';
        }
        $cachePath = $this->cacheDir . '/' . sha1($key) . '.jpg';
        // A photo that already has the tablet's shape has nothing to fill;
        // an empty marker file remembers that without decoding it again.
        $nonePath = $cachePath . '.none';

        if (is_file($cachePath)) {
            return $cachePath;
        }
        if (is_file($nonePath)) {
            return null;
        }

        $result = $this->resizeImage($sourcePath, $cachePath, $fillMode);
        if ($result === null && $fillMode !== self::FILL_BLACK) {
            @touch($nonePath);
        }
        return $result === true ? $cachePath : null;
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

    /**
     * True: written. False: the picture could not be read or written.
     * Null (fill modes only): the photo covers the whole target already.
     */
    private function resizeImage(string $sourcePath, string $destPath, string $fillMode = self::FILL_BLACK): ?bool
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
        try {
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

            if ($fillMode === self::FILL_BLACK) {
                $scale = min(1.0, $this->maxWidth / $width, $this->maxHeight / $height);
                $targetW = max(1, (int) round($width * $scale));
                $targetH = max(1, (int) round($height * $scale));
                $dst = imagecreatetruecolor($targetW, $targetH);
                imagecopyresampled($dst, $src, 0, 0, 0, 0, $targetW, $targetH, $width, $height);
            } else {
                // The photo as large as it fits, like object-fit: contain shows
                // it on the tablet (so a small photo is enlarged here, too).
                $scale = min($this->maxWidth / $width, $this->maxHeight / $height);
                $targetW = min($this->maxWidth, max(1, (int) round($width * $scale)));
                $targetH = min($this->maxHeight, max(1, (int) round($height * $scale)));
                // up to 2px of border is not worth a second file
                if ($this->maxWidth - $targetW <= 2 && $this->maxHeight - $targetH <= 2) {
                    return null;
                }
                $dst = $fillMode === self::FILL_BLUR
                    ? $this->blurredFill($src, $width, $height)
                    : $this->averageFill($src, $width, $height);
                imagecopyresampled(
                    $dst,
                    $src,
                    intdiv($this->maxWidth - $targetW, 2),
                    intdiv($this->maxHeight - $targetH, 2),
                    0,
                    0,
                    $targetW,
                    $targetH,
                    $width,
                    $height
                );
            }

            $tmp = $destPath . '.tmp';
            $ok = imagejpeg($dst, $tmp, 82);
            if ($ok) {
                rename($tmp, $destPath);
            }
            return $ok;
        } finally {
            if ($previousLimit !== false) {
                ini_set('memory_limit', $previousLimit);
            }
        }
    }

    /**
     * The whole target filled with the photo itself, cropped to cover it,
     * strongly blurred and a little darker so the photo stands out. Blurred
     * at 1/16 size and enlarged in two steps: far cheaper than blurring
     * the full picture, and enlarging smooths it further.
     */
    private function blurredFill(\GdImage $src, int $width, int $height): \GdImage
    {
        $smallW = max(8, intdiv($this->maxWidth, 16));
        $smallH = max(8, intdiv($this->maxHeight, 16));
        $cover = max($smallW / $width, $smallH / $height);
        $cropW = min($width, max(1, (int) round($smallW / $cover)));
        $cropH = min($height, max(1, (int) round($smallH / $cover)));

        $small = imagecreatetruecolor($smallW, $smallH);
        imagecopyresampled(
            $small,
            $src,
            0,
            0,
            intdiv($width - $cropW, 2),
            intdiv($height - $cropH, 2),
            $smallW,
            $smallH,
            $cropW,
            $cropH
        );
        for ($i = 0; $i < 4; $i++) {
            imagefilter($small, IMG_FILTER_GAUSSIAN_BLUR);
        }
        imagefilter($small, IMG_FILTER_BRIGHTNESS, -30);

        $mid = imagecreatetruecolor($smallW * 4, $smallH * 4);
        imagecopyresampled($mid, $small, 0, 0, 0, 0, $smallW * 4, $smallH * 4, $smallW, $smallH);
        imagefilter($mid, IMG_FILTER_GAUSSIAN_BLUR);
        imagefilter($mid, IMG_FILTER_GAUSSIAN_BLUR);

        $dst = imagecreatetruecolor($this->maxWidth, $this->maxHeight);
        imagecopyresampled($dst, $mid, 0, 0, 0, 0, $this->maxWidth, $this->maxHeight, $smallW * 4, $smallH * 4);
        return $dst;
    }

    /** The whole target in the photo's average colour. */
    private function averageFill(\GdImage $src, int $width, int $height): \GdImage
    {
        // down to 1x1 in two steps: one single step skips most pixels
        $small = imagecreatetruecolor(16, 16);
        imagecopyresampled($small, $src, 0, 0, 0, 0, 16, 16, $width, $height);
        $r = $g = $b = 0;
        for ($y = 0; $y < 16; $y++) {
            for ($x = 0; $x < 16; $x++) {
                $rgb = imagecolorat($small, $x, $y);
                $r += ($rgb >> 16) & 0xFF;
                $g += ($rgb >> 8) & 0xFF;
                $b += $rgb & 0xFF;
            }
        }
        $dst = imagecreatetruecolor($this->maxWidth, $this->maxHeight);
        imagefill($dst, 0, 0, imagecolorallocate($dst, intdiv($r, 256), intdiv($g, 256), intdiv($b, 256)));
        return $dst;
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
