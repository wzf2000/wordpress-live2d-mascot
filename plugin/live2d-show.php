<?php
/*
Plugin Name: WordPress Live2D Mascot
Plugin URI: https://github.com/wzf2000/wordpress-live2d-mascot
Description: 为 WordPress 提供看板娘互动；管理员自行导入有权使用的 Core 与模型，插件不附带这些资源。
Version: 3.14.5
Author: wzf2000
Author URI: https://github.com/wzf2000
License: GPL-2.0-or-later
License URI: https://github.com/wzf2000/wordpress-live2d-mascot/blob/main/LICENSE
Update URI: https://github.com/wzf2000/wordpress-live2d-mascot
Text Domain: live2d-show
Domain Path: /languages
Requires PHP: 8.2
*/
if (!defined('ABSPATH')) exit;
const L2D_MASCOT_VERSION = '3.14.5';
const L2D_MASCOT_CATALOG_GRACE_SECONDS = 900;
const L2D_MASCOT_CATALOG_KEEP_RECENT = 3;
const L2D_MASCOT_CATALOG_INDEX_OPTION = 'live2d_mascot_catalog_index_v1';
require_once __DIR__ . '/includes/admin-import.php';
function wzf_mascot_action_links($links) {
    if (current_user_can('manage_options')) {
        $links = ['settings'=>'<a href="' . esc_url(admin_url('options-general.php?page=wzf-mascot')) . ('">' . esc_html__('Settings', 'live2d-show') . '</a>')] + $links;
    }
    return $links;
}
add_filter('plugin_action_links_' . plugin_basename(__FILE__), 'wzf_mascot_action_links');
add_filter('network_admin_plugin_action_links_' . plugin_basename(__FILE__), 'wzf_mascot_action_links');
function wzf_mascot_row_meta($links, $plugin_file) {
    if ($plugin_file !== plugin_basename(__FILE__)) return $links;
    $links = wzf_mascot_action_links($links);
    $links[] = '<a href="' . esc_url('https://github.com/wzf2000/wordpress-live2d-mascot#readme') . ('">' . esc_html__('Documentation', 'live2d-show') . '</a>');
    $links[] = '<a href="' . esc_url('https://github.com/wzf2000/wordpress-live2d-mascot/issues') . ('">' . esc_html__('Feedback', 'live2d-show') . '</a>');
    return $links;
}
add_filter('plugin_row_meta', 'wzf_mascot_row_meta', 10, 2);
function wzf_haru_visible($user) {
    return !metadata_exists('user',$user->ID,'show_live2d_front') || get_user_meta($user->ID,'show_live2d_front',true)==='true';
}
// Optional server-managed presentation for installations retaining their own terms.
// No backend upload/editor endpoint accepts HTML or changes these fields.
function wzf_mascot_presentation($resources, $uploads) {
    if (!array_key_exists('presentation', $resources)) return [];
    $value = $resources['presentation'];
    if (!is_array($value) || count($value) !== 3 || array_diff(array_keys($value), ['terms','termsVersion','consentText'])) {
        throw new RuntimeException(__('Site terms configuration is invalid.', 'live2d-show'));
    }
    $terms = wzf_mascot_path($value['terms'] ?? null);
    $path = wzf_mascot_no_links($uploads['path'] . '/' . $terms);
    if (!str_ends_with($terms, '.html') || !is_file($path) || !is_readable($path) || filesize($path) > 2 * 1024 * 1024) {
        throw new RuntimeException(__('Site terms file is invalid.', 'live2d-show'));
    }
    foreach (['termsVersion'=>200,'consentText'=>2000] as $key=>$limit) {
        $text = $value[$key] ?? null;
        if (!is_string($text) || trim($text) === '' || strlen($text) > $limit || strip_tags($text) !== $text || preg_match('/[\x00-\x1f\x7f]/', $text)) {
            throw new RuntimeException(__('Site terms information must be valid plain text.', 'live2d-show'));
        }
    }
    return ['terms'=>$uploads['url'] . $terms, 'termsVersion'=>$value['termsVersion'], 'consentText'=>$value['consentText']];
}
function wzf_mascot_catalog_locale(): string {
    $locale = function_exists('determine_locale') ? determine_locale() : (function_exists('get_locale') ? get_locale() : 'en_US');
    if (!is_string($locale)) $locale = 'en_US';
    $clean = preg_replace('/[^A-Za-z0-9_]/', '_', $locale);
    $clean = is_string($clean) ? trim($clean, '_') : '';
    if ($clean === '' || strlen($clean) > 32) return 'default';
    return $clean;
}
function wzf_mascot_catalog_filename(string $locale, string $sha256): string {
    return 'catalog-' . $locale . '-' . substr($sha256, 0, 12) . '.json';
}
function wzf_mascot_catalog_prune(string $dir, ?string $locale, ?string $keep = null, bool $immediate = false): void {
    if (!is_dir($dir) || is_link($dir) || !is_readable($dir)) return;
    $pattern = $locale === null
        ? '/\Acatalog-[A-Za-z0-9_-]{1,32}-[0-9a-f]{12}\.json\z/D'
        : '/\Acatalog-' . preg_quote($locale, '/') . '-[0-9a-f]{12}\.json\z/D';
    $entries = @scandir($dir);
    if (!is_array($entries)) return;
    if ($locale === null || $immediate) {
        foreach ($entries as $entry) {
            if ($entry === $keep || !preg_match($pattern, $entry)) continue;
            $path = $dir . '/' . $entry;
            if (!is_link($path) && is_file($path)) @unlink($path);
        }
        return;
    }
    $now = time();
    $candidates = [];
    foreach ($entries as $entry) {
        if ($entry === $keep || !preg_match($pattern, $entry)) continue;
        $path = $dir . '/' . $entry;
        if (is_link($path) || !is_file($path)) continue;
        clearstatcache(true, $path);
        $mtime = @filemtime($path);
        $candidates[] = ['path' => $path, 'mtime' => is_int($mtime) ? $mtime : 0];
    }
    usort($candidates, static function (array $a, array $b): int {
        return $b['mtime'] <=> $a['mtime'];
    });
    $retained = 0;
    foreach ($candidates as $item) {
        if ($retained < L2D_MASCOT_CATALOG_KEEP_RECENT && ($now - $item['mtime']) < L2D_MASCOT_CATALOG_GRACE_SECONDS) {
            $retained++;
            continue;
        }
        @unlink($item['path']);
    }
}
function l2d_mascot_catalog_existing_locales(string $dir): array {
    if (!is_dir($dir) || is_link($dir) || !is_readable($dir)) return [];
    $entries = @scandir($dir);
    if (!is_array($entries)) return [];
    $locales = [];
    foreach ($entries as $entry) {
        if (preg_match('/\Acatalog-([A-Za-z0-9_-]{1,32})-[0-9a-f]{12}\.json\z/D', $entry, $match)) {
            $locales[$match[1]] = true;
        }
    }
    return array_keys($locales);
}
function l2d_mascot_catalog_assets_info(): ?array {
    $asset_raw = @file_get_contents(__DIR__ . '/haru-assets.json');
    if (!is_string($asset_raw)) return null;
    try {
        $assets = json_decode($asset_raw, true, 32, JSON_THROW_ON_ERROR);
        if (!is_array($assets)) return null;
        foreach (['engine', 'loader', 'css', 'shaders', 'terms'] as $key) {
            if (!is_string($assets[$key] ?? null)) return null;
            wzf_mascot_path(rtrim($assets[$key], '/'));
        }
    } catch (Throwable $e) {
        return null;
    }
    return ['assets' => $assets, 'sha' => hash('sha256', $asset_raw)];
}
function wzf_mascot_catalog_write(array $uploads, string $locale, array $payload): ?string {
    $dir = $uploads['path'] ?? '';
    $url_base = $uploads['url'] ?? '';
    if (!is_string($dir) || $dir === '' || !is_string($url_base) || $url_base === '') return null;
    try {
        wzf_mascot_no_links($dir);
    } catch (Throwable $e) {
        return null;
    }
    if (!is_dir($dir)) return null;
    $raw = function_exists('wp_json_encode')
        ? wp_json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)
        : json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if (!is_string($raw) || $raw === '') return null;
    $sha = hash('sha256', $raw);
    $filename = wzf_mascot_catalog_filename($locale, $sha);
    $target = $dir . '/' . $filename;
    clearstatcache(true, $target);
    $stat = @lstat($target);
    if ($stat !== false && ($stat['mode'] & 0170000) === 0100000 && $stat['nlink'] === 1 && $stat['size'] === strlen($raw) && is_readable($target)) {
        @touch($target);
        clearstatcache(true, $target);
        wzf_mascot_catalog_prune($dir, $locale, $filename, false);
        return $url_base . $filename;
    }
    if (!is_writable($dir)) return null;
    if ($stat !== false && (($stat['mode'] & 0170000) !== 0100000 || $stat['nlink'] !== 1)) return null;
    $temp = $dir . '/.catalog-' . $locale . '-' . bin2hex(random_bytes(8)) . '.tmp';
    $written = false;
    try {
        $handle = @fopen($temp, 'x+b');
        if (!$handle) return null;
        try {
            $ok = fwrite($handle, $raw) === strlen($raw) && fflush($handle);
        } finally {
            fclose($handle);
        }
        if (!$ok) return null;
        @chmod($temp, 0644);
        if (!@rename($temp, $target)) return null;
        $written = true;
    } catch (Throwable $e) {
        return null;
    } finally {
        if (!$written && is_file($temp) && !is_link($temp)) @unlink($temp);
    }
    wzf_mascot_catalog_prune($dir, $locale, $filename, false);
    return $url_base . $filename;
}
// Server-managed hints only. The engine checks the active model's texture
// reference before fetching a preview. The catalog never reads either image.
function l2d_mascot_texture_preview($hint): ?array {
    if (!is_array($hint) || count($hint) > 3 || array_diff(array_keys($hint), ['source','file','full'])) return null;
    $source = $hint['source'] ?? null;
    $file = $hint['file'] ?? null;
    if (!is_string($file) || !preg_match('/\Apreview-[0-9a-f]{16}\.webp\z/D', $file) ||
        !is_string($source) || strlen($source) > 1024 || !str_ends_with($source, '.png')) return null;
    try { wzf_mascot_path($source); }
    catch (RuntimeException $e) { return null; }
    $preview = ['source'=>$source, 'file'=>$file];
    if (array_key_exists('full', $hint)) {
        if (!is_string($hint['full']) || !preg_match('/\Afull-[0-9a-f]{16}\.webp\z/D', $hint['full'])) return null;
        $preview['full'] = $hint['full'];
    }
    return $preview;
}
// A poster belongs to one idle pose. Layout size and dock position can vary,
// but the model-space scale and translation must match the captured frame.
function l2d_mascot_idle_poster($hint, array $character): ?string {
    if (!is_array($hint) || array_diff(array_keys($hint), ['file','idle','renderScale','renderX','renderY'])) return null;
    $file = $hint['file'] ?? null;
    if (!is_string($file) || !preg_match('/\Aidle-[0-9a-f]{16}\.webp\z/D', $file) ||
        !is_string($hint['idle'] ?? null) || $hint['idle'] !== $character['idle']) return null;
    foreach (['renderScale'=>1, 'renderX'=>0, 'renderY'=>0] as $key=>$default) {
        $expected = array_key_exists($key, $hint) ? $hint[$key] : $default;
        $actual = array_key_exists($key, $character) ? $character[$key] : $default;
        if ((!is_int($expected) && !is_float($expected)) || !is_finite($expected) ||
            (!is_int($actual) && !is_float($actual)) || !is_finite($actual) ||
            ($key === 'renderScale' && $expected <= 0) || (float)$expected !== (float)$actual) return null;
    }
    return $file;
}
function wzf_mascot_frontend_payload($resources): ?array {
    if (!is_array($resources) || !is_array($resources['core'] ?? null) || empty($resources['core']) || empty($resources['characters']) || !is_array($resources['characters'])) return null;
    $available = array_filter($resources['characters'], function($c) { return is_array($c) && wzf_mascot_character_status($c) === 'active'; });
    if (!$available) return null;
    try {
        $uploads = wzf_mascot_uploads();
        $core = wzf_mascot_path($resources['core']['path'] ?? null);
        $core_path = wzf_mascot_no_links($uploads['path'].'/'.$core);
        if (($resources['core']['sha256'] ?? '') !== WZF_MASCOT_CORE_SHA || !is_file($core_path) || !is_readable($core_path) || filesize($core_path) < 1 || filesize($core_path) > 8 * 1024 * 1024) return null;
        $characters = [];
        $index_entries = [];
        $previews = is_array($resources['texturePreviews'] ?? null) ? $resources['texturePreviews'] : [];
        $posters = is_array($resources['idlePosters'] ?? null) ? $resources['idlePosters'] : [];
        foreach ($available as $id=>$c) {
            try { $root = wzf_mascot_character_display_check($id, $c, $uploads); }
            catch (Throwable $e) { continue; }
            $c['dialogue'] = wzf_mascot_dialogue($c['dialogue'] ?? []);
            // Keep the HTTP entry cheap: catalog filtering happens after the loader loads it.
            $c['presets'] = wzf_mascot_presets($c['presets'] ?? [], null, null);
            unset($c['presetWarnings'], $c['hitWarnings']);
            $c['hitBindings'] = wzf_mascot_hit_bindings($c['hitBindings'] ?? []);
            $c['captureAllowed'] = ($c['captureAllowed'] ?? false) === true;
            unset($c['texturePreview'], $c['idlePoster']);
            if ($posters && $c['root'] === $root . '/' && isset($posters[$c['root']])) {
                $poster = l2d_mascot_idle_poster($posters[$c['root']], $c);
                if ($poster !== null) $c['idlePoster'] = $poster;
            }
            // A same-ID model replacement has a new root and must not inherit the old preview.
            if ($previews && !$c['captureAllowed'] && $c['root'] === $root . '/' && isset($previews[$c['root']])) {
                $hint = l2d_mascot_texture_preview($previews[$c['root']]);
                if ($hint !== null) $c['texturePreview'] = $hint;
            }
            foreach (['motionLabels', 'expressionLabels'] as $label_key) {
                if (isset($c[$label_key]) && is_array($c[$label_key])) {
                    $clean_labels = [];
                    foreach ($c[$label_key] as $lk => $lv) {
                        $key_str = is_int($lk) ? (string)$lk : $lk;
                        if (is_string($key_str) && $key_str !== '' && is_string($lv) && trim($lv) !== '' && strlen($lv) <= 120 && strip_tags($lv) === $lv && !preg_match('/[\x00-\x1f\x7f]/', $lv)) {
                            $clean_labels[$key_str] = trim($lv);
                        }
                    }
                    if ($clean_labels) $c[$label_key] = $clean_labels;
                    else unset($c[$label_key]);
                } else {
                    unset($c[$label_key]);
                }
            }
            $thumbnail = wzf_mascot_thumbnail_url($c);
            $thumbnail_rel = ($thumbnail !== null && is_string($c['thumbnail'] ?? null)) ? $c['thumbnail'] : null;
            unset($c['status'], $c['restoreStatus'], $c['thumbnail']);
            if ($thumbnail !== null) $c['thumbnail'] = $thumbnail;
            $c['root'] = $uploads['url'] . $root . '/';
            $characters[$id] = $c;
            $index_entries[(string)$id] = ['root' => $root, 'file' => $c['file'], 'thumbnail' => $thumbnail_rel];
        }
        if (!$characters) return null;
        $assets_info = l2d_mascot_catalog_assets_info();
        if ($assets_info === null) return null;
        $assets = $assets_info['assets'];
        $presentation = wzf_mascot_presentation($resources, $uploads);
        $terms_rel = isset($presentation['terms']) && is_string($resources['presentation']['terms'] ?? null) ? $resources['presentation']['terms'] : null;
    } catch (Throwable $e) { return null; }
    $base=plugins_url('',__FILE__).'/';
    $first=reset($characters);
    $catalog=[
        'snapToEdge'=>($resources['snapToEdge'] ?? true) !== false,
        'mobilePauseOnInput'=>($resources['mobilePauseOnInput'] ?? true) !== false,
        'characters'=>$characters,
        'core'=>$uploads['url'].$core,
        'engine'=>$base.$assets['engine'],
        'model'=>$first['root'],
        'shaders'=>$base.$assets['shaders'],
        'terms'=>$presentation['terms'] ?? ($base.$assets['terms']),
        'i18n'=>wzf_mascot_frontend_translations(),
    ];
    if (isset($presentation['consentText'])) $catalog['consentText'] = $presentation['consentText'];
    return [
        'uploads'=>$uploads,
        'base'=>$base,
        'assets'=>$assets,
        'assetsSha'=>$assets_info['sha'],
        'corePath'=>$core,
        'termsPath'=>$terms_rel,
        'entries'=>$index_entries,
        'termsVersion'=>$presentation['termsVersion'] ?? '2026-10-08-user-import-v1',
        'mobileEnabled'=>($resources['mobileEnabled'] ?? false) === true,
        'catalog'=>$catalog,
    ];
}
function l2d_mascot_catalog_index_entry(array $resources, array $data, string $filename): array {
    return [
        'version' => L2D_MASCOT_VERSION,
        'configVersion' => wzf_mascot_config_version($resources),
        'assetsSha' => $data['assetsSha'],
        'uploadsPath' => $data['uploads']['path'],
        'uploadsUrl' => $data['uploads']['url'],
        'filename' => $filename,
        'mobileEnabled' => $data['mobileEnabled'],
        'termsVersion' => $data['termsVersion'],
        'base' => $data['base'],
        'assets' => $data['assets'],
        'corePath' => $data['corePath'],
        'termsPath' => $data['termsPath'],
        'entries' => $data['entries'],
    ];
}
function l2d_mascot_catalog_index_lookup($resources, string $locale): ?array {
    if (!is_array($resources) || !is_array($resources['core'] ?? null) || ($resources['core']['sha256'] ?? '') !== WZF_MASCOT_CORE_SHA) return null;
    if (!function_exists('get_option') || !function_exists('plugins_url')) return null;
    $index = get_option(L2D_MASCOT_CATALOG_INDEX_OPTION, null);
    if (!is_array($index) || !isset($index[$locale]) || !is_array($index[$locale])) return null;
    $entry = $index[$locale];
    if (($entry['version'] ?? null) !== L2D_MASCOT_VERSION) return null;
    if (($entry['configVersion'] ?? null) !== wzf_mascot_config_version($resources)) return null;
    $assets_info = l2d_mascot_catalog_assets_info();
    if ($assets_info === null || ($entry['assetsSha'] ?? null) !== $assets_info['sha']) return null;
    try {
        $uploads = wzf_mascot_uploads();
        if (($entry['uploadsPath'] ?? null) !== $uploads['path'] || ($entry['uploadsUrl'] ?? null) !== $uploads['url']) return null;
        if (($entry['base'] ?? null) !== (plugins_url('', __FILE__) . '/')) return null;
        $filename = $entry['filename'] ?? null;
        if (!is_string($filename) || !preg_match('/\Acatalog-' . preg_quote($locale, '/') . '-[0-9a-f]{12}\.json\z/D', $filename)) return null;
        $catalog_path = wzf_mascot_no_links($uploads['path'] . '/' . $filename);
        if (!is_file($catalog_path) || !is_readable($catalog_path) || filesize($catalog_path) < 2) return null;
        $core_rel = wzf_mascot_path($entry['corePath'] ?? null);
        $core_path = wzf_mascot_no_links($uploads['path'] . '/' . $core_rel);
        if (!is_file($core_path) || !is_readable($core_path) || filesize($core_path) < 1 || filesize($core_path) > 8 * 1024 * 1024) return null;
        if (($entry['termsPath'] ?? null) !== null) {
            $terms_rel = wzf_mascot_path($entry['termsPath']);
            $terms_path = wzf_mascot_no_links($uploads['path'] . '/' . $terms_rel);
            if (!str_ends_with($terms_rel, '.html') || !is_file($terms_path) || !is_readable($terms_path) || filesize($terms_path) > 2 * 1024 * 1024) return null;
        }
        $entries = $entry['entries'] ?? null;
        if (!is_array($entries) || !$entries) return null;
        foreach ($entries as $item) {
            if (!is_array($item)) return null;
            $root = wzf_mascot_path($item['root'] ?? null);
            $file = wzf_mascot_path($item['file'] ?? null);
            foreach ([$file, 'catalog.json'] as $rel) {
                $path = wzf_mascot_no_links($uploads['path'] . '/' . $root . '/' . $rel);
                if (!is_file($path) || !is_readable($path) || filesize($path) < 1 || filesize($path) > 8 * 1024 * 1024) return null;
            }
            if (($item['thumbnail'] ?? null) !== null) {
                $thumb = wzf_mascot_no_links($uploads['path'] . '/' . wzf_mascot_path($item['thumbnail']));
                if (!is_file($thumb) || !is_readable($thumb) || filesize($thumb) < 1 || filesize($thumb) > 2 * 1024 * 1024) return null;
            }
        }
    } catch (Throwable $e) {
        return null;
    }
    return [
        'catalogUrl' => $uploads['url'] . $filename,
        'mobileEnabled' => ($entry['mobileEnabled'] ?? false) === true,
        'termsVersion' => (string)($entry['termsVersion'] ?? '2026-10-08-user-import-v1'),
        'base' => $entry['base'],
        'assets' => $assets_info['assets'],
    ];
}
function wzf_mascot_catalog_refresh($resources): ?string {
    if (!function_exists('plugins_url')) return null;
    $locale = wzf_mascot_catalog_locale();
    $data = wzf_mascot_frontend_payload($resources);
    if ($data === null) {
        try {
            $uploads = wzf_mascot_uploads();
            wzf_mascot_catalog_prune($uploads['path'], null, null, true);
        } catch (Throwable $e) {}
        if (function_exists('delete_option')) delete_option(L2D_MASCOT_CATALOG_INDEX_OPTION);
        return null;
    }
    $primary_url = wzf_mascot_catalog_write($data['uploads'], $locale, $data['catalog']);
    $index = [];
    if ($primary_url !== null) {
        $index[$locale] = l2d_mascot_catalog_index_entry($resources, $data, basename($primary_url));
    }
    $siblings = l2d_mascot_catalog_existing_locales($data['uploads']['path']);
    if ($siblings && function_exists('switch_to_locale') && function_exists('restore_previous_locale')) {
        foreach ($siblings as $other_locale) {
            if ($other_locale === $locale) continue;
            if (!switch_to_locale($other_locale)) continue;
            try {
                if (function_exists('unload_textdomain')) unload_textdomain('live2d-show', true);
                if (function_exists('load_plugin_textdomain') && function_exists('wzf_mascot_load_textdomain')) wzf_mascot_load_textdomain();
                $other_data = wzf_mascot_frontend_payload($resources);
                if ($other_data !== null) {
                    $other_url = wzf_mascot_catalog_write($other_data['uploads'], $other_locale, $other_data['catalog']);
                    if ($other_url !== null) {
                        $index[$other_locale] = l2d_mascot_catalog_index_entry($resources, $other_data, basename($other_url));
                    }
                }
            } finally {
                restore_previous_locale();
                if (function_exists('unload_textdomain')) unload_textdomain('live2d-show', true);
                if (function_exists('load_plugin_textdomain') && function_exists('wzf_mascot_load_textdomain')) wzf_mascot_load_textdomain();
            }
        }
    }
    if (function_exists('update_option') && function_exists('delete_option')) {
        if ($index) update_option(L2D_MASCOT_CATALOG_INDEX_OPTION, $index, false);
        else delete_option(L2D_MASCOT_CATALOG_INDEX_OPTION);
    }
    return $primary_url;
}
function wzf_haru_output() {
    if (is_admin() || in_array($GLOBALS['pagenow']??'', ['wp-login.php','wp-register.php','wp-signup.php','wp-activate.php'],true)) return;
    if (is_user_logged_in() && !wzf_haru_visible(wp_get_current_user())) return;
    $resources = get_option(WZF_MASCOT_OPTION, []);
    $locale = wzf_mascot_catalog_locale();
    $cached = l2d_mascot_catalog_index_lookup($resources, $locale);
    if ($cached !== null) {
        $data = $cached;
        $catalog_url = $cached['catalogUrl'];
    } else {
        $data = wzf_mascot_frontend_payload($resources);
        if ($data === null) return;
        $catalog_url = wzf_mascot_catalog_write($data['uploads'], $locale, $data['catalog']);
    }
    // This flag exposes only an optional local tool, never server data or authority.
    // Logged-in HTML must bypass shared page caches (WordPress's normal contract).
    $config=['version'=>'3.14.5','diagnosticsAllowed'=>current_user_can('manage_options') === true,'accountEndpoint'=>admin_url('admin-ajax.php'),'mobileEnabled'=>$data['mobileEnabled'],'termsVersion'=>$data['termsVersion']];
    if ($catalog_url !== null) {
        $config['catalogUrl'] = $catalog_url;
    } else {
        $config = array_merge($config, $data['catalog']);
    }
    wzf_mascot_print_frontend($config, $data['base'].$data['assets']['css'], $data['base'].$data['assets']['loader']);
}
function wzf_mascot_print_frontend(array $config, string $stylesheet, string $loader): void {
    echo '<link rel="stylesheet" href="'.esc_url($stylesheet).'">';
    $print_scripts = static function () use ($config, $loader): void {
        echo '<script id="wzf-live2d-config" type="application/json">'.wp_json_encode($config, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT).'</script>';
        echo '<script defer src="'.esc_url($loader).'"></script>';
    };
    if (!did_action('wp_footer')) {
        add_action('wp_footer', $print_scripts, 20);
        return;
    }
    $print_scripts();
}
add_action('wp_print_scripts','wzf_haru_output');
function wzf_haru_profile($user) {
    echo ('<section class="wzf-mascot-profile" aria-labelledby="wzf-mascot-profile-title"><h3 id="wzf-mascot-profile-title">Live2D Mascot</h3><p>' . esc_html__('Control whether this account allows the mascot to appear on the frontend.', 'live2d-show') . '</p>');
    wp_nonce_field('wzf_haru_profile','wzf_haru_nonce');
    echo '<label class="wzf-mascot-profile-choice"><input name="live2d_front" type="checkbox" value="1" ' . checked(wzf_haru_visible($user),true,false) . ('> ' . esc_html__('Allow the mascot on the frontend', 'live2d-show') . '</label><p>' . esc_html__('Character selection, favorites, size and visibility are stored in this browser. Mobile display requires administrator permission and separate browser opt-in. Reduced motion always prevents display. You must still accept the terms and show the mascot on the frontend.', 'live2d-show') . '</p>');
    if (current_user_can('manage_options')) echo '<p><a href="' . esc_url(admin_url('options-general.php?page=wzf-mascot')) . ('">' . esc_html__('Manage Core and character resources', 'live2d-show') . '</a></p>');
    echo '</section>';
}
add_action('show_user_profile','wzf_haru_profile');add_action('edit_user_profile','wzf_haru_profile');
function wzf_haru_profile_save($uid) {
    if(!current_user_can('edit_user',$uid) || !isset($_POST['wzf_haru_nonce']) || !is_string($_POST['wzf_haru_nonce']) || !wp_verify_nonce(wp_unslash($_POST['wzf_haru_nonce']),'wzf_haru_profile'))return;
    update_user_meta($uid,'show_live2d_front',isset($_POST['live2d_front'])?'true':'false');
}
add_action('personal_options_update','wzf_haru_profile_save');add_action('edit_user_profile_update','wzf_haru_profile_save');
