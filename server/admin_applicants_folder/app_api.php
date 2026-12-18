<?php
/**
 * app_api.php - the data connection of the EGYPlasma Staff mobile app (register.egyplasma.com/admin/applicants/app_api.php)
 *
 * The app signs in with the same staff accounts as these pages (table admin_users) and gets a random
 * token; it never keeps the password. The token is sent in the header X-Egy-Token.
 *   - tokens are in the table admin_app_tokens (created automatically), stored only as a SHA-256 hash
 *   - a token stops working when the account is disabled or its password is changed, after 60 days
 *     without use, or when the person signs out in the app
 *   - the same permissions as the pages (applicants, evaluate, attendance, news); every change is
 *     written to the staff activity log (admin_log), marked "app"
 *
 * Requests: GET  app_api.php?op=NAME&...           (reading)
 *           POST app_api.php   JSON {"op": NAME, ...} (changes; news/announcement pictures as multipart form)
 * Answer:   JSON {"ok": true, ...} or {"ok": false, "error": "..."} with an HTTP error code.
 */
date_default_timezone_set('Africa/Cairo');
define('AUTH_NO_BAR', 1);
ini_set('display_errors', '0');                // a PHP notice must never break the JSON answer
error_reporting(E_ALL);

/* ---------------------------------------------------------------- the app's pages run on the phone: allow them */
$origin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
$allowed = ['https://localhost', 'capacitor://localhost', 'http://localhost', 'ionic://localhost'];
if ($origin !== '' && (in_array($origin, $allowed, true) || preg_match('#^http://(localhost|127\.0\.0\.1)(:\d+)?$#', $origin))) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Vary: Origin');
    header('Access-Control-Allow-Headers: Content-Type, X-Egy-Token');
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Max-Age: 86400');
}
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') { http_response_code(204); exit; }
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function api_out(array $o, int $code = 200): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($o, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function api_fail(string $msg, int $code = 400, array $extra = []): void { api_out(['ok' => false, 'error' => $msg] + $extra, $code); }

set_exception_handler(function ($e) {
    error_log('app_api.php: ' . $e->getMessage() . ' @' . $e->getLine());
    api_fail('Something went wrong on the server. Please try again.', 500);
});

require_once __DIR__ . '/auth.php';          // database ($conn), admin_users, admin_log, permissions
require_once __DIR__ . '/attendance_lib.php';
require_once __DIR__ . '/cards_lib.php';
at_install();

const API_TOKEN_DAYS = 60;
const API_VERSION    = 1;

auth_exec("CREATE TABLE IF NOT EXISTS admin_app_tokens (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    pass_mark CHAR(64) NOT NULL DEFAULT '',
    device VARCHAR(120) NOT NULL DEFAULT '',
    created_at DATETIME NULL,
    last_used DATETIME NULL,
    ip VARCHAR(45) NOT NULL DEFAULT ''
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

/* ---------------------------------------------------------------- the request */
$IN = $_GET;
$ctype = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    if (strpos($ctype, 'application/json') !== false) {
        $body = json_decode((string)file_get_contents('php://input'), true);
        if (!is_array($body)) { api_fail('The request could not be read.'); }
        $IN = $body + $IN;
    } else {
        $IN = $_POST + $IN;
    }
}
$OP = (string)($IN['op'] ?? '');
$IS_POST = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST';
function in_s(string $k, int $max = 500): string { global $IN; return mb_substr(trim((string)($IN[$k] ?? '')), 0, $max); }
function in_i(string $k): int { global $IN; return (int)($IN[$k] ?? 0); }

/* ---------------------------------------------------------------- tokens */
function api_pass_mark(array $u): string { return hash('sha256', 'egy-app|' . (string)$u['pass_hash']); }
function api_user_out(array $u): array
{
    return ['username' => (string)$u['username'], 'name' => (string)($u['fullname'] !== '' ? $u['fullname'] : $u['username']),
            'owner' => (bool)(int)$u['is_owner'], 'perms' => auth_perm_list($u)];
}
/** The staff member of this request, from X-Egy-Token (or null) */
function api_me(): ?array
{
    static $me = false;
    if ($me !== false) { return $me; }
    $me = null;
    $tok = (string)($_SERVER['HTTP_X_EGY_TOKEN'] ?? '');
    if (!preg_match('/^[a-f0-9]{64}$/', $tok)) { return null; }
    $row = auth_q("SELECT * FROM admin_app_tokens WHERE token_hash = ? LIMIT 1", 's', [hash('sha256', $tok)])[0] ?? null;
    if (!$row) { return null; }
    $u = auth_q("SELECT * FROM admin_users WHERE id = ? LIMIT 1", 'i', [(int)$row['user_id']])[0] ?? null;
    $stale = strtotime((string)($row['last_used'] ?: $row['created_at'])) < time() - API_TOKEN_DAYS * 86400;
    if (!$u || !(int)$u['active'] || !hash_equals((string)$row['pass_mark'], api_pass_mark($u)) || $stale) {
        auth_exec("DELETE FROM admin_app_tokens WHERE id = ?", 'i', [(int)$row['id']]);
        return null;
    }
    if (strtotime((string)$row['last_used']) < time() - 300) {
        auth_exec("UPDATE admin_app_tokens SET last_used = ?, ip = ? WHERE id = ?", 'ssi', [auth_now(), auth_ip(), (int)$row['id']]);
    }
    $u['perm_list'] = auth_perm_list($u);
    $u['token_id']  = (int)$row['id'];
    return $me = $u;
}
function api_need(string $perm = ''): array
{
    $u = api_me();
    if (!$u) { api_fail('Please sign in again.', 401, ['signin' => true]); }
    if ((int)$u['must_change']) { api_fail('Please change your password on the website first (My account), then sign in again.', 403); }
    if ($perm !== '' && !in_array($perm, $u['perm_list'], true)) {
        auth_log('denied', 'app: ' . $GLOBALS['OP'] . ' needs "' . $perm . '"', $u);
        api_fail('You do not have the permission for this (' . (AUTH_PERMS[$perm][0] ?? $perm) . ').', 403);
    }
    return $u;
}
function api_log(string $action, string $details): void
{
    $u = api_me();
    auth_log($action, 'app · ' . $details, $u);
}

/* ---------------------------------------------------------------- courses */
function api_table(string $title): string { return preg_replace('/[^a-z0-9_]/', '', str_replace(' ', '_', strtolower(trim($title)))); }
function api_course(string $code): array
{
    if (!preg_match('/^[A-Za-z0-9_-]{1,32}$/', $code)) { api_fail('Choose an event.'); }
    $c = auth_q("SELECT * FROM courses WHERE courseCode = ? LIMIT 1", 's', [$code])[0] ?? null;
    if (!$c) { api_fail('This event was not found.', 404); }
    $c['_table'] = api_table((string)$c['courseTitle']);
    return $c;
}
function api_table_ok(string $t): bool
{
    if ($t === '') { return false; }
    try { return (bool)mysqli_query(auth_db(), "SELECT 1 FROM `$t` LIMIT 1"); } catch (Throwable $e) { return false; }
}
function api_course_open(array $c): bool
{
    $end = strtotime((string)$c['courseApplicationEnd']);
    return $end && time() < $end && (string)$c['courseStatus'] !== 'Preparation';
}
function api_course_out(array $c): array
{
    $s = substr((string)$c['courseStart'], 0, 10); $e = substr((string)$c['courseEnd'], 0, 10) ?: $s; $today = date('Y-m-d');
    return ['code' => (string)$c['courseCode'], 'title' => (string)$c['courseTitle'], 'start' => $s, 'end' => $e,
            'deadline' => (string)$c['courseApplicationEnd'], 'status' => (string)$c['courseStatus'], 'location' => (string)($c['courseLocation'] ?? ''),
            'open' => api_course_open($c), 'running' => $s !== '' && $s <= $today && $today <= $e,
            'dates' => card_dates((string)$c['courseStart'], (string)$c['courseEnd'])];
}
const API_ACCEPTED = "(userEvaluation = 'yes' OR userEvaluation = 'wait')";
function api_name(array $u): string { return trim(preg_replace('/\s+/u', ' ', (string)$u['userFirst'] . ' ' . (string)$u['userLast'])); }
function api_clean(string $v): string { return trim(str_replace('_', ' ', $v)); }
function api_users(array $ids): array
{
    $ids = array_values(array_unique(array_filter(array_map('intval', $ids))));
    $out = [];
    foreach (array_chunk($ids, 500) as $chunk) {
        foreach (auth_q("SELECT * FROM users WHERE userID IN (" . implode(',', $chunk) . ")") as $u) { $out[(int)$u['userID']] = $u; }
    }
    return $out;
}
/** Present count of an event: today (daily method) or attended (once) */
function api_present(array $c, array $AT, string $day): int
{
    $t = $c['_table'];
    if ($AT['mode'] === 'daily') {
        if ($day === '') { return 0; }
        $ids = array_flip(array_map('intval', array_column(auth_q("SELECT userID FROM `$t` WHERE " . API_ACCEPTED), 'userID')));
        $n = 0;
        foreach (auth_q("SELECT userID FROM attendance_days WHERE courseCode = ? AND day = ? AND status = 'present'", 'ss', [(string)$c['courseCode'], $day]) as $r) {
            if (isset($ids[(int)$r['userID']])) { $n++; }
        }
        return $n;
    }
    return (int)(auth_q("SELECT COUNT(*) AS n FROM `$t` WHERE " . API_ACCEPTED . " AND LOWER(userAttendance) = 'yes'")[0]['n'] ?? 0);
}
/** The day the scans go to (daily method): today if it is an event day, else the last past day, else the first */
function api_day(array $AT, string $want = ''): string
{
    if ($AT['mode'] !== 'daily' || !$AT['days']) { return ''; }
    if ($want !== '' && in_array($want, $AT['days'], true)) { return $want; }
    $today = date('Y-m-d');
    if (in_array($today, $AT['days'], true)) { return $today; }
    $past = array_values(array_filter($AT['days'], function ($d) use ($today) { return $d < $today; }));
    return $past ? end($past) : $AT['days'][0];
}
function api_docs(array $c, int $uid, string $last): array
{
    $DOCS = ['id' => ['ID / passport', 'ids'], 'card' => ['University card', 'cards'], 'transcript' => ['Transcript', 'transcripts'],
             'recommendation' => ['Recommendation letter', 'recommendations']];
    $out = [];
    foreach ($DOCS as $kind => $d) {
        $dir  = __DIR__ . '/../../' . $c['_table'] . '/' . $d[1] . '/';
        $path = $dir . $uid . '_' . $last . '_' . $c['courseCode'] . '_' . $kind . '.pdf';
        if (!is_file($path)) {
            $found = glob($dir . $uid . '_*_' . $c['courseCode'] . '_' . $kind . '.pdf') ?: [];
            $path = $found ? $found[0] : '';
        }
        $out[$kind] = ['kind' => $kind, 'label' => $d[0], 'path' => $path, 'has' => $path !== '',
                       'size' => $path !== '' ? (int)@filesize($path) : 0, 'date' => $path !== '' ? date('Y-m-d', (int)@filemtime($path)) : ''];
    }
    return $out;
}
function api_text($v): string
{
    $v = (string)$v;
    if (strpos($v, '<') !== false) { $v = strip_tags(preg_replace('#<br\s*/?>|</p>|</div>|</li>#i', "\n", $v)); }
    return trim(html_entity_decode($v, ENT_QUOTES | ENT_HTML5, 'UTF-8'));
}

/* =================================================================================================
 * Operations
 * ============================================================================================== */
switch ($OP) {

/* ---------------------------------------------------------------- sign in / out */
case 'ping':
    api_out(['ok' => true, 'version' => API_VERSION, 'time' => date('c')]);

case 'login':
    if (!$IS_POST) { api_fail('Use POST.', 405); }
    if (auth_blocked()) { api_fail('Too many wrong passwords. Please wait 15 minutes and try again.', 429); }
    $username = mb_strtolower(in_s('username', 190));
    $password = (string)($IN['password'] ?? '');
    $rows = $username !== '' ? auth_q("SELECT * FROM admin_users WHERE username = ? OR (email <> '' AND LOWER(email) = ?) LIMIT 1", 'ss', [$username, $username]) : [];
    $u = $rows[0] ?? null;
    if (!$u || !(int)$u['active'] || !password_verify($password, (string)$u['pass_hash'])) {
        auth_log('login_failed', 'app · ' . mb_substr($username, 0, 60), ['id' => $u['id'] ?? 0, 'username' => $username]);
        usleep(400000);
        api_fail('Wrong username or password.', 401);
    }
    if ((int)$u['must_change']) { api_fail('Please change your password on the website first (My account), then sign in here.', 403); }
    $tok = bin2hex(random_bytes(32));
    auth_exec("INSERT INTO admin_app_tokens (user_id, token_hash, pass_mark, device, created_at, last_used, ip) VALUES (?, ?, ?, ?, ?, ?, ?)", 'issssss',
              [(int)$u['id'], hash('sha256', $tok), api_pass_mark($u), in_s('device', 120), auth_now(), auth_now(), auth_ip()]);
    auth_exec("UPDATE admin_users SET last_login = ? WHERE id = ?", 'si', [auth_now(), (int)$u['id']]);
    auth_log('login', 'app · ' . in_s('device', 120), $u);
    $u['perm_list'] = auth_perm_list($u);
    api_out(['ok' => true, 'token' => $tok, 'user' => api_user_out($u)]);

case 'logout':
    $u = api_me();
    if ($u) { auth_exec("DELETE FROM admin_app_tokens WHERE id = ?", 'i', [$u['token_id']]); auth_log('logout', 'app', $u); }
    api_out(['ok' => true]);

case 'me':
    $u = api_need();
    api_out(['ok' => true, 'user' => api_user_out($u)]);

/* ---------------------------------------------------------------- home: every event with its numbers */
case 'overview':
    $u = api_need();
    $seeApps = in_array('applicants', $u['perm_list'], true);
    $seeAtt  = in_array('attendance', $u['perm_list'], true);
    $all = auth_q("SELECT * FROM courses");
    usort($all, function ($a, $b) { return strcmp((string)$b['courseStart'], (string)$a['courseStart']); });
    $events = []; $recent = []; $weekAgo = time() - 7 * 86400; $dayAgo = time() - 86400;
    foreach ($all as $k => $c) {
        $c['_table'] = api_table((string)$c['courseTitle']);
        $e = api_course_out($c);
        $e['counts'] = null;
        $recentWanted = $k < 12 || $e['open'] || $e['running'];
        if (($seeApps || $seeAtt) && $recentWanted && api_table_ok($c['_table'])) {
            $rows = auth_q("SELECT userID, userStatus, userEvaluation, userAttendance, `date` FROM `{$c['_table']}`");
            $n = ['all' => count($rows), 'Submitted' => 0, 'Completed' => 0, 'Incomplete' => 0, 'yes' => 0, 'wait' => 0, 'no' => 0, 'new24' => 0, 'new7' => 0];
            foreach ($rows as $r) {
                $st = (string)$r['userStatus']; if (isset($n[$st])) { $n[$st]++; }
                $ev = strtolower(trim((string)$r['userEvaluation'])); if (in_array($ev, ['yes', 'wait', 'no'], true)) { $n[$ev]++; }
                $t = strtotime((string)$r['date']);
                if ($t && $t >= $weekAgo) { $n['new7']++; if ($t >= $dayAgo) { $n['new24']++; } }
                if ($seeApps && $e['open'] && $t && $t >= $weekAgo) { $recent[] = ['code' => $e['code'], 'id' => (int)$r['userID'], 'status' => $st, 'time' => $t]; }
            }
            $AT = at_settings((string)$c['courseCode'], $c);
            $day = api_day($AT);
            $n['accepted'] = $n['yes'] + $n['wait'];
            $n['present'] = $seeAtt ? api_present($c, $AT, $day) : null;
            $e['mode'] = $AT['mode']; $e['day'] = $day; $e['dayNo'] = $day !== '' ? array_search($day, $AT['days'], true) + 1 : 0; $e['days'] = count($AT['days']);
            $e['counts'] = $seeApps ? $n : ['accepted' => $n['accepted'], 'present' => $n['present']];
        }
        $events[] = $e;
    }
    usort($recent, function ($a, $b) { return $b['time'] <=> $a['time']; });
    $recent = array_slice($recent, 0, 15);
    $users = api_users(array_column($recent, 'id'));
    foreach ($recent as &$r) {
        $x = $users[$r['id']] ?? null;
        $r['name'] = $x ? api_name($x) : 'ID ' . $r['id'];
        $r['university'] = $x ? api_clean((string)$x['userUniversity']) : '';
        $r['when'] = date('c', $r['time']); unset($r['time']);
    }
    unset($r);
    api_out(['ok' => true, 'user' => api_user_out($u), 'events' => $events, 'recent' => $recent, 'now' => date('c')]);

/* ---------------------------------------------------------------- applicants of one event */
case 'applicants':
    api_need('applicants');
    $c = api_course(in_s('c', 40));
    if (!api_table_ok($c['_table'])) { api_out(['ok' => true, 'event' => api_course_out($c), 'list' => []]); }
    $rows = auth_q("SELECT * FROM `{$c['_table']}`");
    $users = api_users(array_column($rows, 'userID'));
    $list = [];
    foreach ($rows as $a) {
        $id = (int)$a['userID']; $x = $users[$id] ?? null;
        if (!$x) { continue; }
        $list[] = ['id' => $id, 'cid' => isset($a['userCourseID']) && $a['userCourseID'] !== '' && $a['userCourseID'] !== null ? (int)$a['userCourseID'] : null,
                   'name' => api_name($x), 'email' => (string)$x['userEmail'], 'phone' => (string)($x['userPhone'] ?? ''),
                   'university' => api_clean((string)($x['userUniversity'] ?? '')), 'faculty' => api_clean((string)($x['userFaculty'] ?? '')),
                   'level' => (string)($x['userLevel'] ?? ''), 'country' => api_clean((string)($x['userCountry'] ?? '')),
                   'status' => (string)$a['userStatus'], 'eval' => strtolower(trim((string)$a['userEvaluation'])),
                   'att' => strtolower(trim((string)$a['userAttendance'])), 'date' => (string)($a['date'] ?? '')];
    }
    usort($list, function ($p, $q) { return [($p['cid'] ?? 1e9), $p['id']] <=> [($q['cid'] ?? 1e9), $q['id']]; });
    api_out(['ok' => true, 'event' => api_course_out($c), 'list' => $list, 'pay' => ['Transfer', 'Cash']]);

case 'applicant':
    $me = api_need('applicants');
    $c = api_course(in_s('c', 40));
    $id = in_i('id');
    $a = auth_q("SELECT * FROM `{$c['_table']}` WHERE userID = ? LIMIT 1", 'i', [$id])[0] ?? null;
    $x = auth_q("SELECT * FROM users WHERE userID = ? LIMIT 1", 'i', [$id])[0] ?? null;
    if (!$a || !$x) { api_fail('This applicant was not found in this event.', 404); }
    $last = trim(preg_replace('/\s+/u', ' ', (string)$x['userLast']));
    $docs = api_docs($c, $id, $last);
    foreach ($docs as &$d) { unset($d['path']); } unset($d);
    $prev = [];
    foreach (auth_q("SELECT courseCode, courseTitle, courseStart FROM courses WHERE courseCode <> ?", 's', [(string)$c['courseCode']]) as $pc) {
        $t = api_table((string)$pc['courseTitle']);
        if (!api_table_ok($t)) { continue; }
        $r = auth_q("SELECT userEvaluation, userAttendance, userStatus FROM `$t` WHERE userID = ? LIMIT 1", 'i', [$id])[0] ?? null;
        if ($r) { $prev[] = ['code' => (string)$pc['courseCode'], 'title' => (string)$pc['courseTitle'], 'start' => substr((string)$pc['courseStart'], 0, 10),
                             'eval' => strtolower(trim((string)$r['userEvaluation'])), 'att' => strtolower(trim((string)$r['userAttendance'])), 'status' => (string)$r['userStatus']]; }
    }
    usort($prev, function ($p, $q) { return strcmp($q['start'], $p['start']); });
    $AT = at_settings((string)$c['courseCode'], $c);
    $marks = at_marks((string)$c['courseCode'], $id)[$id] ?? [];
    api_out(['ok' => true, 'event' => api_course_out($c),
        'person' => ['id' => $id, 'cid' => $a['userCourseID'] !== null && $a['userCourseID'] !== '' ? (int)$a['userCourseID'] : null,
                     'first' => (string)$x['userFirst'], 'last' => (string)$x['userLast'], 'name' => api_name($x),
                     'email' => (string)$x['userEmail'], 'phone' => (string)($x['userPhone'] ?? ''), 'university' => api_clean((string)($x['userUniversity'] ?? '')),
                     'faculty' => api_clean((string)($x['userFaculty'] ?? '')), 'level' => (string)($x['userLevel'] ?? ''), 'country' => api_clean((string)($x['userCountry'] ?? '')),
                     'account' => (string)($x['userStatus'] ?? '')],
        'app' => ['status' => (string)$a['userStatus'], 'eval' => strtolower(trim((string)$a['userEvaluation'])), 'evalRaw' => (string)$a['userEvaluation'],
                  'fees' => (string)($a['userFeesReduced'] ?? ''), 'pay' => (string)($a['userPaymentMethod'] ?? ''),
                  'att' => strtolower(trim((string)$a['userAttendance'])), 'date' => (string)($a['date'] ?? ''),
                  'motivation' => api_text($a['userMotivation'] ?? ''), 'abstractTitle' => api_text($a['userAbstractTitle'] ?? ''), 'abstract' => api_text($a['userAbstract'] ?? '')],
        'attendance' => ['mode' => $AT['mode'], 'days' => $AT['days'], 'marks' => (object)$marks, 'result' => $AT['mode'] === 'daily' ? at_result($marks, $AT) : null],
        'docs' => array_values($docs), 'previous' => $prev, 'canEvaluate' => in_array('evaluate', $me['perm_list'], true), 'pay' => ['Transfer', 'Cash']]);

case 'doc':                                    // one uploaded PDF of an applicant
    api_need('applicants');
    $c = api_course(in_s('c', 40));
    $id = in_i('id'); $kind = in_s('kind', 20);
    $x = auth_q("SELECT userLast FROM users WHERE userID = ? LIMIT 1", 'i', [$id])[0] ?? null;
    if (!$x) { api_fail('Not found.', 404); }
    $docs = api_docs($c, $id, trim(preg_replace('/\s+/u', ' ', (string)$x['userLast'])));
    $d = $docs[$kind] ?? null;
    if (!$d || !$d['has']) { api_fail('This document was not uploaded.', 404); }
    header('Content-Type: application/pdf');
    header('Content-Length: ' . filesize($d['path']));
    header('Content-Disposition: inline; filename="' . $id . '_' . $kind . '.pdf"');
    readfile($d['path']);
    exit;

case 'evaluate':
    if (!$IS_POST) { api_fail('Use POST.', 405); }
    api_need('evaluate');
    $c = api_course(in_s('c', 40));
    $id = in_i('id');
    $ev = in_s('eval', 20); $fee = in_s('fees', 40); $pay = in_s('pay', 40);
    if (!in_array($ev, ['yes', 'wait', 'no', ''], true)) { api_fail('Choose Accepted, Waiting or Rejected.'); }
    $old = auth_q("SELECT userEvaluation, userFeesReduced, userPaymentMethod FROM `{$c['_table']}` WHERE userID = ? LIMIT 1", 'i', [$id])[0] ?? null;
    if (!$old) { api_fail('This applicant was not found in this event.', 404); }
    if (!auth_exec("UPDATE `{$c['_table']}` SET userEvaluation = ?, userFeesReduced = ?, userPaymentMethod = ? WHERE userID = ?", 'sssi', [$ev, $fee, $pay, $id])) {
        api_fail('Not saved. Please try again.', 500);
    }
    api_log('change', 'evaluation ' . $c['courseCode'] . ' #' . $id . ': ' . ($old['userEvaluation'] ?: '—') . ' → ' . ($ev ?: '—')
                      . ($fee !== '' ? ', fees ' . $fee : '') . ($pay !== '' ? ', ' . $pay : ''));
    api_out(['ok' => true, 'eval' => $ev, 'fees' => $fee, 'pay' => $pay]);

/* ---------------------------------------------------------------- attendance */
case 'att_list':                               // everything the phone needs to take the attendance, also offline
    $me = api_need('attendance');
    $c = api_course(in_s('c', 40));
    $code = (string)$c['courseCode'];
    $AT = at_settings($code, $c);
    $apps = api_table_ok($c['_table']) ? auth_q("SELECT userID, userAttendance, userEvaluation FROM `{$c['_table']}` WHERE " . API_ACCEPTED) : [];
    $users = api_users(array_column($apps, 'userID'));
    $tokens = card_tokens($conn, $code);
    $marks = $AT['mode'] === 'daily' ? at_marks($code) : [];
    $people = [];
    foreach ($apps as $a) {
        $id = (int)$a['userID']; $x = $users[$id] ?? null;
        if (!$x || isset($people[$id])) { continue; }
        if (!isset($tokens[$id])) { $tokens[$id] = card_token($conn, $code, $id); }   // every accepted person gets a card code
        $people[$id] = ['id' => $id, 'name' => api_name($x), 'org' => trim(implode(' · ', array_filter([api_clean((string)$x['userFaculty']), api_clean((string)$x['userUniversity'])]))),
                        'phone' => (string)($x['userPhone'] ?? ''), 'token' => (string)$tokens[$id], 'eval' => strtolower(trim((string)$a['userEvaluation'])),
                        'att' => strtolower(trim((string)$a['userAttendance'])), 'marks' => (object)($marks[$id] ?? [])];
    }
    $people = array_values($people);
    usort($people, function ($p, $q) { return strcasecmp($p['name'], $q['name']); });
    api_out(['ok' => true, 'event' => api_course_out($c), 'mode' => $AT['mode'], 'days' => $AT['days'], 'day' => api_day($AT, in_s('d', 10)),
             'need' => at_need($AT), 'rule' => at_rule_text($AT), 'people' => $people, 'time' => date('c')]);

case 'att_mark':                               // one or more marks (scans, taps, or the phone's saved offline marks)
    if (!$IS_POST) { api_fail('Use POST.', 405); }
    $me = api_need('attendance');
    $c = api_course(in_s('c', 40));
    $code = (string)$c['courseCode']; $t = $c['_table'];
    $AT = at_settings($code, $c);
    $items = $IN['items'] ?? [];
    if (!is_array($items) || !$items) { api_fail('Nothing to save.'); }
    $items = array_slice($items, 0, 3000);
    $results = []; $changed = 0;
    foreach ($items as $it) {
        $cid = mb_substr((string)($it['cid'] ?? ''), 0, 40);
        $res = ['cid' => $cid, 'ok' => false];
        $uid = (int)($it['id'] ?? 0);
        $raw = trim((string)($it['raw'] ?? ''));
        if (!$uid && $raw !== '') {
            if (preg_match('/^\d{1,9}$/', $raw)) { $uid = (int)$raw; }
            else {
                $card = card_find($conn, $raw);
                if (!$card) { $results[] = array_merge($res, ['kind' => 'bad', 'msg' => 'Unknown card. This QR is not an EGYPlasma attendee card.']); continue; }
                if (strcasecmp($card['courseCode'], $code) !== 0) {
                    $other = auth_q("SELECT courseTitle FROM courses WHERE courseCode = ? LIMIT 1", 's', [$card['courseCode']])[0]['courseTitle'] ?? $card['courseCode'];
                    $results[] = array_merge($res, ['kind' => 'bad', 'msg' => 'This card is for another event: ' . $other . '.']); continue;
                }
                $uid = (int)$card['userID'];
            }
        }
        $app = $uid ? (auth_q("SELECT userAttendance FROM `$t` WHERE userID = ? AND " . API_ACCEPTED . " LIMIT 1", 'i', [$uid])[0] ?? null) : null;
        $x   = $uid ? (auth_q("SELECT userFirst, userLast FROM users WHERE userID = ? LIMIT 1", 'i', [$uid])[0] ?? null) : null;
        $res['id'] = $uid; $res['name'] = $x ? api_name($x) : ($uid ? 'ID ' . $uid : '');
        if (!$app) { $results[] = array_merge($res, ['kind' => 'bad', 'msg' => $x ? 'Not accepted in this event.' : 'No applicant with this ID.']); continue; }
        $status = array_key_exists('status', $it) ? (string)$it['status'] : ($AT['mode'] === 'daily' ? 'present' : 'yes');   // a scan = present
        $scan = !empty($it['scan']);
        if ($AT['mode'] === 'daily') {
            $day = (string)($it['day'] ?? '');
            if ($day === '') { $day = api_day($AT); }
            if (!in_array($day, $AT['days'], true)) { $results[] = array_merge($res, ['kind' => 'bad', 'msg' => 'This day is not one of the event days.']); continue; }
            if (!in_array($status, ['present', 'absent', ''], true)) { $status = 'present'; }
            $marks = at_marks($code, $uid)[$uid] ?? [];
            if ($scan && ($marks[$day] ?? '') === 'present') {
                $r = at_result($marks, $AT);
                $results[] = array_merge($res, ['ok' => true, 'kind' => 'already', 'msg' => 'Already marked present on this day.', 'day' => $day, 'status' => 'present', 'days' => $r['present'] . ' of ' . $r['total']]);
                continue;
            }
            if (!at_mark($code, $uid, $day, $status, (string)$me['username'])) { $results[] = array_merge($res, ['kind' => 'bad', 'msg' => 'Not saved - try again.']); continue; }
            if ($status === '') { unset($marks[$day]); } else { $marks[$day] = $status; }
            $state = at_sync($t, $uid, $marks, $AT, API_ACCEPTED, (string)$app['userAttendance']);
            $r = at_result($marks, $AT);
            $changed++;
            $results[] = array_merge($res, ['ok' => true, 'kind' => 'ok', 'day' => $day, 'status' => $status, 'att' => $state, 'days' => $r['present'] . ' of ' . $r['total'],
                                 'msg' => $status === 'present' ? 'Present - day ' . (array_search($day, $AT['days'], true) + 1) . '.' : ($status === 'absent' ? 'Absent.' : 'Mark removed.')]);
        } else {
            if (!in_array($status, ['yes', 'no', ''], true)) { $status = 'yes'; }
            if ($scan && strtolower(trim((string)$app['userAttendance'])) === 'yes') {
                $results[] = array_merge($res, ['ok' => true, 'kind' => 'already', 'msg' => 'Already marked as attended.', 'att' => 'yes']); continue;
            }
            if (!auth_exec("UPDATE `$t` SET userAttendance = ? WHERE userID = ? AND " . API_ACCEPTED, 'si', [$status, $uid])) {
                $results[] = array_merge($res, ['kind' => 'bad', 'msg' => 'Not saved - try again.']); continue;
            }
            $changed++;
            $results[] = array_merge($res, ['ok' => true, 'kind' => 'ok', 'att' => $status, 'msg' => $status === 'yes' ? 'Attended.' : ($status === 'no' ? 'Absent.' : 'Mark removed.')]);
        }
    }
    if ($changed) {
        $offline = count(array_filter($items, function ($i) { return !empty($i['offline']); }));
        api_log('change', 'attendance ' . $code . ': ' . $changed . ' mark' . ($changed === 1 ? '' : 's')
                . ($offline ? ' (' . $offline . ' taken offline)' : '') . (count($items) === 1 && isset($results[0]['name']) ? ' · ' . $results[0]['name'] . ' ' . ($results[0]['msg'] ?? '') : ''));
    }
    api_out(['ok' => true, 'results' => $results, 'count' => api_present($c, $AT, api_day($AT, in_s('d', 10)))]);

/* ---------------------------------------------------------------- news of www.egyplasma.com */
case 'news_list':
case 'news_get':
case 'news_save':
case 'news_delete':
    $me = api_need('news');
    require_once __DIR__ . '/news_admin_lib.php';
    if (!$NW_READY) { api_fail('The news pages of www.egyplasma.com were not found from here.', 500); }
    $picUrl = function (string $title) {
        if (!function_exists('news_image_path') || !function_exists('news_image_url') || news_image_path($title) === '') { return ''; }
        return nw_abs(news_image_url($title));
    };
    $newsUrl = function (int $id) { return function_exists('news_url') ? nw_abs(news_url($id)) : 'https://www.egyplasma.com/tools/news.php'; };
    if ($OP === 'news_list') {
        $rows = nw_q("SELECT newsID, newsTitle, newsDate, newsVisits FROM news ORDER BY newsDate DESC LIMIT 300");
        $list = array_map(function ($r) use ($picUrl, $newsUrl) {
            return ['id' => (int)$r['newsID'], 'title' => (string)$r['newsTitle'], 'date' => substr((string)$r['newsDate'], 0, 10), 'views' => (int)$r['newsVisits'],
                    'image' => $picUrl((string)$r['newsTitle']), 'url' => $newsUrl((int)$r['newsID'])];
        }, $rows);
        api_out(['ok' => true, 'list' => $list]);
    }
    if ($OP === 'news_get') {
        $r = nw_row(in_i('id'));
        if (!$r) { api_fail('This news item was not found.', 404); }
        api_out(['ok' => true, 'item' => ['id' => (int)$r['newsID'], 'title' => (string)$r['newsTitle'], 'date' => substr((string)$r['newsDate'], 0, 10),
                 'content' => (string)$r['newsContent'], 'views' => (int)$r['newsVisits'], 'image' => $picUrl((string)$r['newsTitle']), 'url' => $newsUrl((int)$r['newsID'])]]);
    }
    if (!$IS_POST) { api_fail('Use POST.', 405); }
    if ($OP === 'news_delete') {
        $id = in_i('id'); $row = $id ? nw_row($id) : null;
        if (!$row) { api_fail('This news item was not found.', 404); }
        if (!nw_x("DELETE FROM news WHERE newsID = ?", 'i', [$id])) { api_fail('Not deleted. Please try again.', 500); }
        nw_delete_main_picture((string)$row['newsTitle']);
        if (function_exists('news_gallery'))     { foreach (news_gallery($id) as $g)     { @unlink(news_dir() . basename((string)$g['name'])); } }
        if (function_exists('news_attachments')) { foreach (news_attachments($id) as $f) { @unlink(news_dir('files') . basename((string)$f['name'])); } }
        nw_x("UPDATE announcements SET newsID = NULL WHERE newsID = ?", 'i', [$id]);
        api_log('news_delete', '#' . $id . ' ' . $row['newsTitle']);
        api_out(['ok' => true]);
    }
    /* news_save: id (0 = new), title, date, content, image (file, needed for a new item) */
    $id = in_i('id'); $old = $id ? nw_row($id) : null;
    if ($id && !$old) { api_fail('This news item was not found.', 404); }
    $title = nw_clean_title(in_s('title', 400)); $content = trim((string)($IN['content'] ?? '')); $date = in_s('date', 10);
    $img = $_FILES['image'] ?? null; $hasImg = $img && ($img['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE;
    $errors = [];
    if ($title === '') { $errors[] = 'Write the title.'; }
    if (mb_strlen($title) > 250) { $errors[] = 'The title is too long (250 characters at most).'; }
    if ($content === '') { $errors[] = 'Write the text of the news.'; }
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || !strtotime($date)) { $errors[] = 'Choose the publishing date.'; }
    if ($hasImg && $img['error'] !== UPLOAD_ERR_OK) { $errors[] = 'Main picture: ' . nw_upload_error((int)$img['error']); }
    if (!$id && !$hasImg) { $errors[] = 'Choose the main picture.'; }
    if (!$errors && nw_q("SELECT newsID FROM news WHERE newsTitle = ? AND newsID <> ? LIMIT 1", 'si', [$title, $id])) {
        $errors[] = 'Another news item has the same title (they would share one picture). Change the title a little.';
    }
    if ($errors) { api_fail(implode(' ', $errors)); }
    if (!is_dir(news_dir())) { @mkdir(news_dir(), 0755, true); }
    // the text typed on the phone: plain lines become <br>, as the website editor would show them
    if (strpos($content, '<') === false) { $content = nl2br(htmlspecialchars($content, ENT_QUOTES, 'UTF-8'), false); }
    if ($id) {
        $oldTs = strtotime((string)$old['newsDate']) ?: time();
        $newDate = date('Y-m-d', $oldTs) === $date ? date('Y-m-d H:i:s', $oldTs) : $date . ' ' . date('H:i:s');
        if (!nw_x("UPDATE news SET newsTitle = ?, newsContent = ?, newsDate = ?, newsUpdateDate = ? WHERE newsID = ?", 'ssssi', [$title, $content, $newDate, date('Y-m-d H:i:s'), $id])) {
            api_fail('The news could not be saved. Please try again.', 500);
        }
        $oldTitle = (string)$old['newsTitle'];
        if ($oldTitle !== $title && !$hasImg && function_exists('news_image_path')) {
            $oldPath = news_image_path($oldTitle);
            if ($oldPath !== '') { nw_delete_main_picture($title); @rename($oldPath, news_dir() . news_img_base($title) . '.' . pathinfo($oldPath, PATHINFO_EXTENSION)); }
        }
        if ($hasImg && $oldTitle !== $title) { nw_delete_main_picture($oldTitle); }
    } else {
        $newDate = $date . ' ' . date('H:i:s');
        if (!nw_x("INSERT INTO news (newsTitle, newsContent, newsDate, newsUpdateDate, newsVisits) VALUES (?, ?, ?, ?, ?)", 'ssssi', [$title, $content, $newDate, $newDate, 0])) {
            api_fail('The news could not be saved. Please try again.', 500);
        }
        $id = (int)(nw_q("SELECT newsID FROM news WHERE newsTitle = ? ORDER BY newsID DESC LIMIT 1", 's', [$title])[0]['newsID'] ?? 0);
    }
    $note = '';
    if ($hasImg) {
        try {
            $pic = nw_save_picture($img['tmp_name'], news_dir() . '.upload_' . bin2hex(random_bytes(4)));
            nw_delete_main_picture($title);
            rename($pic, news_dir() . news_img_base($title) . '.' . pathinfo($pic, PATHINFO_EXTENSION));
        } catch (Exception $ex) { $note = 'Main picture: ' . $ex->getMessage(); }
    }
    api_log($old ? 'news_edit' : 'news_add', '#' . $id . ' ' . $title);
    api_out(['ok' => true, 'id' => $id, 'note' => $note]);

/* ---------------------------------------------------------------- announcements of the events */
case 'ann_list':
case 'ann_save':
case 'ann_toggle':
case 'ann_delete':
    $me = api_need('news');
    $MAINR = '';
    foreach ([__DIR__ . '/../../../', __DIR__ . '/../../../public_html/', __DIR__ . '/../../'] as $r) { if (is_file($r . 'tools/news_lib.php')) { $MAINR = realpath($r) . '/'; break; } }
    if ($MAINR !== '') { $IMG_DIR = $MAINR . 'images/announcements/'; $IMG_URL = 'https://www.egyplasma.com/images/announcements/'; }
    else               { $IMG_DIR = __DIR__ . '/../../announcements/'; $IMG_URL = 'https://register.egyplasma.com/announcements/'; }
    auth_exec("CREATE TABLE IF NOT EXISTS announcements (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, courseCode VARCHAR(30) NOT NULL DEFAULT '', title VARCHAR(250) NOT NULL DEFAULT '', body TEXT NULL,
        linkUrl VARCHAR(500) NOT NULL DEFAULT '', linkLabel VARCHAR(80) NOT NULL DEFAULT '', image VARCHAR(500) NOT NULL DEFAULT '',
        showHome TINYINT(1) NOT NULL DEFAULT 1, showRegister TINYINT(1) NOT NULL DEFAULT 1, newsID INT NULL, startAt DATETIME NULL, endAt DATETIME NULL,
        active TINYINT(1) NOT NULL DEFAULT 1, createdBy VARCHAR(60) NOT NULL DEFAULT '', createdAt DATETIME NULL, updatedAt DATETIME NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    // an older announcements table may lack these columns
    foreach (['createdBy' => "VARCHAR(60) NOT NULL DEFAULT ''", 'createdAt' => 'DATETIME NULL', 'updatedAt' => 'DATETIME NULL'] as $col => $def) {
        if (!auth_q("SHOW COLUMNS FROM announcements LIKE '$col'")) { auth_exec("ALTER TABLE announcements ADD COLUMN $col $def"); }
    }
    $annOut = function (array $a) {
        $now = time(); $s = strtotime((string)$a['startAt']); $e = strtotime((string)$a['endAt']);
        $state = !(int)$a['active'] ? 'hidden' : ($s && $s > $now ? 'scheduled' : ($e && $e <= $now ? 'ended' : 'live'));
        return ['id' => (int)$a['id'], 'course' => (string)$a['courseCode'], 'title' => (string)$a['title'], 'body' => (string)$a['body'],
                'link' => (string)$a['linkUrl'], 'label' => (string)$a['linkLabel'], 'image' => (string)$a['image'],
                'home' => (bool)(int)$a['showHome'], 'register' => (bool)(int)$a['showRegister'], 'news' => (int)$a['newsID'] ?: null,
                'start' => $a['startAt'] ? date('Y-m-d\TH:i', strtotime((string)$a['startAt'])) : '', 'end' => $a['endAt'] ? date('Y-m-d\TH:i', strtotime((string)$a['endAt'])) : '',
                'active' => (bool)(int)$a['active'], 'state' => $state, 'by' => (string)($a['createdBy'] ?? '')];
    };
    if ($OP === 'ann_list') {
        $courses = array_map(function ($c) { return ['code' => (string)$c['courseCode'], 'title' => (string)$c['courseTitle']]; },
                             auth_q("SELECT courseCode, courseTitle FROM courses ORDER BY courseStart DESC"));
        api_out(['ok' => true, 'list' => array_map($annOut, auth_q("SELECT * FROM announcements ORDER BY id DESC LIMIT 200")), 'courses' => $courses]);
    }
    if (!$IS_POST) { api_fail('Use POST.', 405); }
    $id = in_i('id');
    $old = $id ? (auth_q("SELECT * FROM announcements WHERE id = ? LIMIT 1", 'i', [$id])[0] ?? null) : null;
    if ($id && !$old) { api_fail('This announcement was not found.', 404); }
    if ($OP === 'ann_toggle') {
        $on = !(int)$old['active'];
        auth_exec("UPDATE announcements SET active = ?, updatedAt = ? WHERE id = ?", 'isi', [$on ? 1 : 0, auth_now(), $id]);
        api_log('announce_' . ($on ? 'show' : 'hide'), '#' . $id . ' ' . $old['title']);
        api_out(['ok' => true, 'item' => $annOut(auth_q("SELECT * FROM announcements WHERE id = ? LIMIT 1", 'i', [$id])[0])]);
    }
    if ($OP === 'ann_delete') {
        auth_exec("DELETE FROM announcements WHERE id = ?", 'i', [$id]);
        if ($old['image'] !== '' && strpos($old['image'], $IMG_URL) === 0) { @unlink($IMG_DIR . basename($old['image'])); }
        api_log('announce_delete', '#' . $id . ' ' . $old['title']);
        api_out(['ok' => true]);
    }
    /* ann_save */
    $codes = array_column(auth_q("SELECT courseCode FROM courses"), 'courseCode');
    $dtIn = function ($v) { $t = strtotime(str_replace('T', ' ', (string)$v)); return $t ? date('Y-m-d H:i:s', $t) : null; };
    $bool = function ($k) use ($IN) { $v = $IN[$k] ?? ''; return ($v === true || $v === 1 || $v === '1' || $v === 'true' || $v === 'on') ? 1 : 0; };
    $f = ['courseCode' => in_array(in_s('course', 30), $codes, true) ? in_s('course', 30) : '',
          'title' => mb_substr(trim(preg_replace('/\s+/u', ' ', (string)($IN['title'] ?? ''))), 0, 250),
          'body' => mb_substr(trim(str_replace("\r\n", "\n", (string)($IN['body'] ?? ''))), 0, 5000),
          'linkUrl' => in_s('link', 500), 'linkLabel' => in_s('label', 80), 'showHome' => $bool('home'), 'showRegister' => $bool('register'),
          'startAt' => $dtIn($IN['start'] ?? '') ?? auth_now(), 'endAt' => $dtIn($IN['end'] ?? ''), 'active' => $bool('active')];
    $errors = [];
    if ($f['title'] === '') { $errors[] = 'Write a title.'; }
    if ($f['body'] === '')  { $errors[] = 'Write the text.'; }
    if ($f['linkUrl'] !== '' && !preg_match('#^https?://[^\s<>"]+$#i', $f['linkUrl'])) { $errors[] = 'The button link must start with https://'; }
    if ($f['endAt'] !== null && strtotime($f['endAt']) <= strtotime($f['startAt'])) { $errors[] = '"Show until" must be after "Show from".'; }
    if (!$f['showHome'] && !$f['showRegister']) { $errors[] = 'Choose at least one place to show it.'; }
    $img = $_FILES['image'] ?? null; $hasImg = $img && ($img['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE;
    if ($hasImg && $img['error'] !== UPLOAD_ERR_OK) { $errors[] = 'The picture could not be uploaded (it may be too big).'; }
    if ($errors) { api_fail(implode(' ', $errors)); }
    $now = auth_now();
    if ($old) {
        $ok = auth_exec("UPDATE announcements SET courseCode = ?, title = ?, body = ?, linkUrl = ?, linkLabel = ?, showHome = ?, showRegister = ?, startAt = ?, endAt = ?, active = ?, updatedAt = ? WHERE id = ?",
              'sssssiissisi', [$f['courseCode'], $f['title'], $f['body'], $f['linkUrl'], $f['linkLabel'], $f['showHome'], $f['showRegister'], $f['startAt'], $f['endAt'], $f['active'], $now, $id]);
    } else {
        $ok = auth_exec("INSERT INTO announcements (courseCode, title, body, linkUrl, linkLabel, image, showHome, showRegister, startAt, endAt, active, createdBy, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)",
              'sssssiississs', [$f['courseCode'], $f['title'], $f['body'], $f['linkUrl'], $f['linkLabel'], $f['showHome'], $f['showRegister'], $f['startAt'], $f['endAt'], $f['active'], (string)$me['username'], $now, $now]);
        $id = (int)(auth_q("SELECT MAX(id) AS id FROM announcements WHERE createdBy = ?", 's', [(string)$me['username']])[0]['id'] ?? 0);
    }
    if (!$ok || !$id) { api_fail('The announcement could not be saved. Please try again.', 500); }
    $note = '';
    if ($hasImg) {
        try {
            if (!is_dir($IMG_DIR)) { @mkdir($IMG_DIR, 0755, true); }
            $info = @getimagesize($img['tmp_name']);
            if (!$info) { throw new Exception('the file is not a picture.'); }
            require_once __DIR__ . '/news_admin_lib.php';        // nw_save_picture: resizes and turns phone photos the right way up
            $name = 'announcement_' . $id . '_' . date('ymdHis');
            $saved = nw_save_picture($img['tmp_name'], $IMG_DIR . $name, 1600, 'jpg');
            if ($old && $old['image'] !== '' && strpos($old['image'], $IMG_URL) === 0) { @unlink($IMG_DIR . basename($old['image'])); }
            auth_exec("UPDATE announcements SET image = ? WHERE id = ?", 'si', [$IMG_URL . basename($saved), $id]);
        } catch (Exception $ex) { $note = 'Picture: ' . $ex->getMessage(); }
    }
    api_log($old ? 'announce_edit' : 'announce_add', '#' . $id . ' ' . $f['title']);
    api_out(['ok' => true, 'item' => $annOut(auth_q("SELECT * FROM announcements WHERE id = ? LIMIT 1", 'i', [$id])[0]), 'note' => $note]);

default:
    api_fail('Unknown request.', 404);
}
