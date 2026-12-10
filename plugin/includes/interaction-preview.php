<?php
// GPL-2.0-or-later with the additional permission in LICENSE.
if (!defined('ABSPATH')) exit;

function l2d_mascot_preview_character_patch($character, $fields) {
    $allowed = ['size','offset','renderScale','renderX','renderY','webgl2','idle','welcome','greetings'];
    if (!is_array($fields) || array_diff(array_keys($fields), $allowed)) throw new RuntimeException(__('Interaction draft is invalid.', 'live2d-show'));
    $motions = wzf_mascot_character_catalog($character);
    foreach (['size'=>[140,260], 'offset'=>[-100,100]] as $key=>$range) {
        if (!array_key_exists($key, $fields)) continue;
        $v = $fields[$key];
        if ((!is_string($v) && !is_int($v) && !is_float($v)) || !is_numeric($v)) throw new RuntimeException(__('Size and offset must be valid numbers.', 'live2d-show'));
        $n = (float)$v;
        if (!is_finite($n) || $n < $range[0] || $n > $range[1] || ($key === 'size' && ($n != (int)$n || (int)$n % 10 !== 0))) throw new RuntimeException(__('Size must be 140–260 pixels in steps of 10; offset must be -100–100%.', 'live2d-show'));
        $character[$key] = $key === 'size' ? (int)$n : $n;
    }
    foreach (['renderScale'=>[0.25,4.0], 'renderX'=>[-2.0,2.0], 'renderY'=>[-2.0,2.0]] as $key=>$range) {
        if (!array_key_exists($key, $fields)) continue;
        $v = $fields[$key];
        if ($v === '' || $v === null) { unset($character[$key]); continue; }
        if ((!is_string($v) && !is_int($v) && !is_float($v)) || !is_numeric($v)) throw new RuntimeException(__('Render transform values must be valid numbers.', 'live2d-show'));
        $n = (float)$v;
        $saved = array_key_exists($key, $character) && is_numeric($character[$key]) ? (float)$character[$key] : null;
        $unchanged_legacy = $saved !== null && is_finite($n) && abs($n - $saved) < 1e-9 && ($key !== 'renderScale' || $n > 0);
        if (!is_finite($n) || (!$unchanged_legacy && ($n < $range[0] || $n > $range[1]))) throw new RuntimeException(__('Render scale must be 0.25–4.0; horizontal and vertical render positions must be -2.0–2.0.', 'live2d-show'));
        $character[$key] = $n;
    }
    if (array_key_exists('webgl2', $fields)) {
        if (!is_bool($fields['webgl2'])) throw new RuntimeException(__('WebGL 2 option must be a boolean.', 'live2d-show'));
        $character['webgl2'] = $fields['webgl2'];
    }
    if (array_key_exists('idle', $fields)) {
        if (!is_string($fields['idle']) || !array_key_exists($fields['idle'], $motions)) throw new RuntimeException(__('The idle or welcome motion is not in the current character catalog.', 'live2d-show'));
        $character['idle'] = $fields['idle'];
    }
    if (array_key_exists('welcome', $fields)) {
        if ($fields['welcome'] === '' || $fields['welcome'] === null) $character['welcome'] = null;
        elseif (!is_string($fields['welcome']) || !array_key_exists($fields['welcome'], $motions)) throw new RuntimeException(__('The idle or welcome motion is not in the current character catalog.', 'live2d-show'));
        else $character['welcome'] = $fields['welcome'];
    }
    if (array_key_exists('greetings', $fields)) {
        $greetings = wzf_mascot_list($fields['greetings'], 'Greetings');
        if (count($greetings) > count($motions)) throw new RuntimeException(__('The greeting motion count is invalid.', 'live2d-show'));
        foreach ($greetings as $motion) if (!is_string($motion) || !array_key_exists($motion, $motions)) throw new RuntimeException(__('A greeting motion is not in the current character catalog.', 'live2d-show'));
        if (count(array_unique($greetings)) !== count($greetings)) throw new RuntimeException(__('Greeting motions must not be duplicated.', 'live2d-show'));
        $character['greetings'] = array_values($greetings);
    }
    return $character;
}
function wzf_mascot_preview_draft($character, $raw) {
    if (!is_string($raw) || strlen($raw) > 65536) throw new RuntimeException(__('Interaction draft is invalid.', 'live2d-show'));
    try { $draft = json_decode(json_encode(wzf_mascot_interaction_json($raw), JSON_THROW_ON_ERROR), true, 12, JSON_THROW_ON_ERROR); }
    catch (Throwable $e) { throw new RuntimeException(__('Interaction draft is invalid.', 'live2d-show')); }
    if (!is_array($draft) || !$draft || array_diff(array_keys($draft), ['dialogue','presets','character'])) throw new RuntimeException(__('Interaction draft is invalid.', 'live2d-show'));
    if (array_key_exists('dialogue', $draft)) {
        if (!is_array($draft['dialogue']) || array_diff(array_keys($draft['dialogue']), array_keys(wzf_mascot_line_events()))) throw new RuntimeException(__('Dialogue settings are invalid.', 'live2d-show'));
        foreach ($draft['dialogue'] as $event=>$rule) {
            if (!is_array($rule) || array_diff(array_keys($rule), $event === 'idle' ? ['enabled','cooldown','lines','motions'] : ['enabled','cooldown','lines'])) throw new RuntimeException(__('Dialogue settings are invalid.', 'live2d-show'));
        }
        $character = wzf_mascot_dialogue_patch($character, $draft['dialogue']);
    }
    if (array_key_exists('presets', $draft)) $character = wzf_mascot_presets_patch($character, $draft['presets']);
    if (array_key_exists('character', $draft)) $character = l2d_mascot_preview_character_patch($character, $draft['character']);
    return $character;
}
function wzf_mascot_preview_plan($config, $id, $version, $raw) {
    $character = wzf_mascot_template_character($config, $id, $version);
    $character = wzf_mascot_preview_draft($character, $raw);
    $parsed_draft = json_decode($raw, true);
    $is_character = is_array($parsed_draft) && array_key_exists('character', $parsed_draft);
    $uploads = wzf_mascot_uploads();
    $root = wzf_mascot_character_display_check($id, $character, $uploads);
    $core = wzf_mascot_path($config['core']['path'] ?? null);
    $file = wzf_mascot_no_links($uploads['path'] . '/' . $core);
    if (($config['core']['sha256'] ?? null) !== WZF_MASCOT_CORE_SHA || !is_file($file) || !is_readable($file) || filesize($file) < 1 || filesize($file) > 8*1024*1024) throw new RuntimeException(__('Import the verified Core before previewing.', 'live2d-show'));
    $assets = json_decode(file_get_contents(dirname(__DIR__) . '/haru-assets.json'), true, 16, JSON_THROW_ON_ERROR);
    foreach (['engine','shaders','terms'] as $key) wzf_mascot_path(rtrim($assets[$key] ?? '', '/'));
    $base = plugins_url('', dirname(__DIR__) . '/live2d-show.php') . '/';
    $presentation = wzf_mascot_presentation($config, $uploads);
    $terms = $presentation['terms'] ?? $base . $assets['terms'];
    if (!isset($presentation['terms']) && !is_readable(dirname(__DIR__) . '/' . $assets['terms'])) throw new RuntimeException(__('Site terms file is invalid.', 'live2d-show'));
    $options = array_intersect_key($character, array_flip(['file','idle','welcome','greetings','size','offset','renderScale','renderX','renderY','webgl2']));
    if ($is_character) $options['captureAllowed'] = true;
    $motion_labels = wzf_mascot_character_motions($character);
    $motion_list = [];
    foreach ($motion_labels as $mid => $mlabel) $motion_list[] = ['id' => (string)$mid, 'label' => (string)$mlabel];
    $plan = ['mode'=>$is_character ? 'character' : 'interaction', 'autoStart'=>$is_character,
        'name'=>$character['name'] ?? $id, 'root'=>$uploads['url'] . $root . '/', 'core'=>$uploads['url'] . $core,
        'engine'=>$base . $assets['engine'], 'shaders'=>$base . $assets['shaders'], 'terms'=>$terms, 'options'=>$options,
        'eventLabels'=>wzf_mascot_line_events(), 'dialogue'=>wzf_mascot_dialogue($character['dialogue'] ?? []), 'presets'=>wzf_mascot_current_presets($character),
        'motionCount'=>count($motion_list), 'expressionCount'=>count(wzf_mascot_character_expressions($character))];
    if ($is_character) $plan['motions'] = $motion_list;
    return $plan;
}
function wzf_mascot_preview_labels() {
    return ['title'=>__('Unsaved interaction preview', 'live2d-show'), 'start'=>__('Start preview', 'live2d-show'),
        'stop'=>__('End preview', 'live2d-show'), 'pause'=>__('Pause', 'live2d-show'), 'resume'=>__('Resume', 'live2d-show'),
        'terms'=>__('Check resource terms', 'live2d-show'), 'ready'=>__('Choose a draft rule or preset to try.', 'live2d-show'),
        'characterReady'=>__('Live preview ready. Adjust layout or rendering on the left.', 'live2d-show'),
        'loading'=>__('Loading preview…', 'live2d-show'), 'idle'=>__('Nothing is loaded until you start. Changes remain unsaved.', 'live2d-show'),
        'ended'=>__('Preview ended.', 'live2d-show'), 'failed'=>__('Preview could not load. Check the installed resources and try again.', 'live2d-show'),
        'try'=>__('Simulate trigger', 'live2d-show'), 'none'=>__('No draft lines or presets are available.', 'live2d-show'),
        'noMotion'=>__('No associated motion; showing text only.', 'live2d-show'),
        'disabled'=>__('This rule is disabled.', 'live2d-show'), 'empty'=>__('This rule has no lines.', 'live2d-show'),
        'welcome'=>__('Welcome takes priority over the time-of-day rule. Both run only on the first display.', 'live2d-show'),
        'chatter'=>__('Automatic chatter requires an enabled rule, reader opt-in and automatic dialogue mode.', 'live2d-show'),
        'rules'=>__('Rule notes', 'live2d-show'), 'capabilities'=>__('Runtime capabilities', 'live2d-show'), 'gaze'=>__('Gaze parameters', 'live2d-show'), 'hits'=>__('Hit areas', 'live2d-show'),
        'motions'=>__('Motions', 'live2d-show'), 'expressions'=>__('Expressions', 'live2d-show'),
        'playIdle'=>__('Play idle', 'live2d-show'), 'playWelcome'=>__('Play welcome', 'live2d-show'),
        'playMotion'=>__('Play motion', 'live2d-show'), 'chooseMotion'=>__('Choose motion', 'live2d-show'),
        'capture'=>__('Capture frame as thumbnail', 'live2d-show'),
        'captureRights'=>__('I have the right to use this frame as the character thumbnail on this site.', 'live2d-show'),
        'capturing'=>__('Capturing frame…', 'live2d-show'), 'captured'=>__('Frame captured. Uploading thumbnail…', 'live2d-show'),
        'captureFailed'=>__('Frame capture failed. Ensure the preview is running and try again.', 'live2d-show')];
}
function wzf_mascot_preview_document($plan) {
    $plan['labels'] = wzf_mascot_preview_labels();
    $base = plugins_url('', dirname(__DIR__) . '/live2d-show.php') . '/';
    $asset_ver = defined('L2D_MASCOT_VERSION') ? L2D_MASCOT_VERSION : '3.14.0';
    return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="' . esc_url($base . 'admin.css?ver=' . $asset_ver) . '"></head><body class="wzf-mascot-admin"><main class="wzf-mascot-preview-root"></main><script id="wzf-mascot-preview-data" type="application/json">' . wp_json_encode($plan, JSON_HEX_TAG|JSON_HEX_AMP|JSON_HEX_APOS|JSON_HEX_QUOT) . '</script><script src="' . esc_url($base . 'interaction-preview.js?ver=' . $asset_ver) . '" defer></script></body></html>';
}
function wzf_mascot_preview_post() {
    if (!current_user_can('manage_options')) wp_die(__('Administrator permission is required.', 'live2d-show'), '', ['response'=>403]);
    check_admin_referer('wzf_mascot_interaction_preview');
    try {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || array_diff(array_keys($_POST), ['action','_wpnonce','character','version','draft'])) throw new RuntimeException(__('Interaction draft is invalid.', 'live2d-show'));
        $fields = wzf_mascot_template_post_fields(['character','version','draft']);
        $plan = wzf_mascot_preview_plan(wzf_mascot_task_snapshot()['config'], $fields['character'], $fields['version'], $fields['draft']);
        nocache_headers(); header('Content-Type: text/html; charset=UTF-8'); header('X-Content-Type-Options: nosniff');
        echo wzf_mascot_preview_document($plan);
    } catch (Throwable $e) { wp_send_json_error(['message'=>wzf_mascot_error_message($e)], 400); }
    exit;
}
function wzf_mascot_preview_button($id, $config) {
    echo '<button type="button" class="button wzf-mascot-preview-draft" data-nonce="' . esc_attr(wp_create_nonce('wzf_mascot_interaction_preview')) . '" data-endpoint="' . esc_url(admin_url('admin-post.php')) . '" data-title="' . esc_attr__('Unsaved interaction preview', 'live2d-show') . '" data-close="' . esc_attr__('Close preview', 'live2d-show') . '" data-loading="' . esc_attr__('Preparing preview…', 'live2d-show') . '" data-failed="' . esc_attr__('Preview could not load. Check the installed resources and try again.', 'live2d-show') . '">' . esc_html__('Try unsaved changes', 'live2d-show') . '</button>';
    echo '<p class="description">' . esc_html__('Preview uses this form’s current values without saving them.', 'live2d-show') . '</p>';
}
add_action('admin_post_wzf_mascot_interaction_preview', 'wzf_mascot_preview_post');
