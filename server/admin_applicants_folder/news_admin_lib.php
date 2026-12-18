<?php
/**
 * news_admin_lib.php - the helpers of the news page (news.php), shared with the mobile app (app_api.php).
 * Finds the main site, loads its tools/news_lib.php and works from its tools folder (as news_lib.php expects).
 * Needs auth.php first (for $conn).
 */
if (defined('EGY_NEWS_LIB')) { return; }
define('EGY_NEWS_LIB', 1);
/* ---------------------------------------------------------------- the main site */
function nw_main_root(): string
{
    foreach ([__DIR__ . '/../../../', __DIR__ . '/../../../public_html/', __DIR__ . '/../../'] as $r) {
        if (is_file($r . 'tools/news_lib.php')) { return realpath($r) . '/'; }
    }
    return '';
}
$MAIN = nw_main_root();
if ($MAIN !== '') {
    include_once $MAIN . 'tools/news_lib.php';
    // news_lib.php was written for pages in the tools folder: work from there, so its folders are found the same way
    @chdir($MAIN . 'tools/');
}
function nw_go(string $url): void { header('Location: ' . $url); exit; }
function nw_h($v): string { return htmlspecialchars((string)($v ?? ''), ENT_QUOTES, 'UTF-8'); }
/** Links made by news_lib.php for its own folder -> full addresses that work from this site too */
function nw_abs(string $u): string
{
    if ($u === '' || preg_match('#^(https?:)?//#i', $u) || strpos($u, 'data:') === 0) { return $u; }
    if ($u[0] === '/') { return 'https://www.egyplasma.com' . $u; }
    $u = preg_replace('#^\./#', '', $u);
    $base = 'https://www.egyplasma.com/tools/';
    while (strpos($u, '../') === 0) { $u = substr($u, 3); $base = preg_replace('#[^/]+/$#', '', $base); }
    return $base . $u;
}

/* ---------------------------------------------------------------- the database with the news table */
function nw_conn()
{
    static $c = null;
    if ($c !== null) { return $c; }
    global $MAIN, $conn;
    $c = $conn;
    try { $has = (bool)mysqli_query($conn, "SELECT 1 FROM news LIMIT 1"); } catch (Throwable $e) { $has = false; }
    if (!$has && $MAIN !== '' && is_file($MAIN . 'includes/dbh_inc.php')) {
        $load = function ($file) { include $file; return isset($conn) ? $conn : null; };
        $mc = $load($MAIN . 'includes/dbh_inc.php');
        if ($mc) { $c = $mc; }
    }
    return $c;
}
function nw_q(string $sql, string $types = '', array $args = []): array
{
    try {
        if ($types === '') { $r = mysqli_query(nw_conn(), $sql); return ($r && $r !== true) ? mysqli_fetch_all($r, MYSQLI_ASSOC) : []; }
        $st = mysqli_prepare(nw_conn(), $sql); mysqli_stmt_bind_param($st, $types, ...$args); mysqli_stmt_execute($st);
        $r = mysqli_stmt_get_result($st); $rows = $r ? mysqli_fetch_all($r, MYSQLI_ASSOC) : []; mysqli_stmt_close($st); return $rows;
    } catch (Throwable $e) { error_log('news.php: ' . $e->getMessage()); return []; }
}
function nw_x(string $sql, string $types = '', array $args = []): bool
{
    try {
        if ($types === '') { return (bool)mysqli_query(nw_conn(), $sql); }
        $st = mysqli_prepare(nw_conn(), $sql); mysqli_stmt_bind_param($st, $types, ...$args); $ok = mysqli_stmt_execute($st); mysqli_stmt_close($st); return (bool)$ok;
    } catch (Throwable $e) { error_log('news.php: ' . $e->getMessage()); return false; }
}
function nw_row(int $id): ?array { return nw_q("SELECT * FROM news WHERE newsID = ? LIMIT 1", 'i', [$id])[0] ?? null; }

/* ---------------------------------------------------------------- pictures and files (as tools/news_admin.php) */
function nw_upload_error(int $code): string
{
    switch ($code) {
        case UPLOAD_ERR_INI_SIZE:
        case UPLOAD_ERR_FORM_SIZE: return 'the file is larger than the server allows.';
        case UPLOAD_ERR_PARTIAL:   return 'the upload did not finish, try again.';
        default:                   return 'the file could not be uploaded (error ' . $code . ').';
    }
}
/** Save a picture as $destBase.png (main picture, the name every news page expects) or .jpg (more pictures), at most $maxW wide. */
function nw_save_picture(string $tmp, string $destBase, int $maxW = 1200, string $format = 'png', bool $uploaded = true): string
{
    $info = @getimagesize($tmp);
    if (!$info) { throw new Exception('the file is not a picture.'); }
    [$w, $h, $type] = $info;
    if (!function_exists('imagecreatetruecolor')) {
        $ext = $type === IMAGETYPE_PNG ? 'png' : ($type === IMAGETYPE_JPEG ? 'jpg' : '');
        if ($ext === '') { throw new Exception('please use a JPG or PNG picture.'); }
        $ok = $uploaded ? move_uploaded_file($tmp, $destBase . '.' . $ext) : copy($tmp, $destBase . '.' . $ext);
        if (!$ok) { throw new Exception('the picture could not be saved.'); }
        return $destBase . '.' . $ext;
    }
    switch ($type) {
        case IMAGETYPE_JPEG: $src = @imagecreatefromjpeg($tmp); break;
        case IMAGETYPE_PNG:  $src = @imagecreatefrompng($tmp);  break;
        case IMAGETYPE_GIF:  $src = @imagecreatefromgif($tmp);  break;
        case IMAGETYPE_WEBP: $src = function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($tmp) : false; break;
        default:             $src = false;
    }
    if (!$src) { throw new Exception('this picture type is not supported. Use JPG, PNG or WEBP.'); }
    if ($type === IMAGETYPE_JPEG && function_exists('exif_read_data')) {          // phone photos: the right way up
        $exif = @exif_read_data($tmp);
        $rot = ['3' => 180, '6' => -90, '8' => 90][(string)($exif['Orientation'] ?? '')] ?? 0;
        if ($rot) { $src = imagerotate($src, $rot, 0); $w = imagesx($src); $h = imagesy($src); }
    }
    $nw = min($w, $maxW);
    $nh = (int)round($h * $nw / $w);
    $dst = imagecreatetruecolor($nw, $nh);
    imagefill($dst, 0, 0, imagecolorallocate($dst, 255, 255, 255));
    imagecopyresampled($dst, $src, 0, 0, 0, 0, $nw, $nh, $w, $h);
    if ($format === 'jpg') {
        $out = $destBase . '.jpg';
        $ok  = imagejpeg($dst, $out, 85);
    } else {
        $out = $destBase . '.png';
        $ok  = imagepng($dst, $out, 9);
        clearstatcache();
        if ($ok && filesize($out) > 450 * 1024) { imagetruecolortopalette($dst, true, 256); $ok = imagepng($dst, $out, 9); }
    }
    imagedestroy($src);
    imagedestroy($dst);
    if (!$ok) { throw new Exception('the picture could not be saved.'); }
    return $out;
}
/** Straight quotes in a title become curly quotes (a straight quote breaks the picture address on older pages) */
function nw_clean_title(string $t): string
{
    $open = true;
    return preg_replace_callback('/"/', function () use (&$open) { $q = $open ? '“' : '”'; $open = !$open; return $q; }, $t);
}
function nw_delete_main_picture(string $title): void
{
    foreach (['jpg', 'png'] as $ext) {
        $p = news_dir() . news_img_base($title) . '.' . $ext;
        if (is_file($p)) { @unlink($p); }
    }
}
$NW_FILE_TYPES = ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt', 'zip', 'rar', 'jpg', 'jpeg', 'png'];
$NW_READY = $MAIN !== '' && function_exists('news_dir') && function_exists('news_img_base');
