<?php
/**
 * news.php - the news of www.egyplasma.com, inside the staff board. Needs the "news" permission.
 *
 * The same news system as tools/news_admin.php on the main site (same table `news`, same picture
 * names, same pictures and attachments folders, read through the main site's tools/news_lib.php),
 * but with the staff login and permissions instead of one shared password, and every change written
 * to the staff log.
 *   - list with search, pictures, views
 *   - add / edit: title, date, text (with a live preview), main picture, more pictures, attachments
 *   - delete (with its pictures and attachments)
 * Announcements for events (announcements.php) can still publish a news item; it is edited here afterwards.
 */
require_once __DIR__ . '/auth.php';
$me = auth_require('news');
date_default_timezone_set('Africa/Cairo');

require_once __DIR__ . '/news_admin_lib.php';     // finds the main site, the news table and the picture helpers
$self = 'news.php';

/* ---------------------------------------------------------------------------
 * Actions
 * ------------------------------------------------------------------------ */
$errors = [];
$form   = null;
if ($NW_READY && $_SERVER['REQUEST_METHOD'] === 'POST' && in_array($_POST['action'] ?? '', ['save', 'delete'], true)) {
    if (!auth_csrf_ok()) {
        $errors[] = 'The page was open too long. Please try again.';
    } elseif ($_POST['action'] === 'delete') {
        $id  = (int)($_POST['id'] ?? 0);
        $row = $id ? nw_row($id) : null;
        if ($row && nw_x("DELETE FROM news WHERE newsID = ?", 'i', [$id])) {
            nw_delete_main_picture((string)$row['newsTitle']);
            if (function_exists('news_gallery'))     { foreach (news_gallery($id) as $g)     { @unlink(news_dir() . basename((string)$g['name'])); } }
            if (function_exists('news_attachments')) { foreach (news_attachments($id) as $f) { @unlink(news_dir('files') . basename((string)$f['name'])); } }
            nw_x("UPDATE announcements SET newsID = NULL WHERE newsID = ?", 'i', [$id]);     // an announcement made it: forget the link
            auth_log('news_delete', '#' . $id . ' ' . $row['newsTitle']);
        }
        nw_go($self . '?deleted=1');
    } else {
        /* ----- save (new or edit) ----- */
        $id      = (int)($_POST['id'] ?? 0);
        $old     = $id ? nw_row($id) : null;
        if ($id && !$old) { nw_go($self); }
        $title   = nw_clean_title(trim((string)($_POST['title'] ?? '')));
        $content = trim((string)($_POST['content'] ?? ''));
        $date    = (string)($_POST['date'] ?? '');
        $form    = ['id' => $id, 'title' => $title, 'content' => $content, 'date' => $date];
        if ($title === '')                       { $errors[] = 'Write the title.'; }
        if (mb_strlen($title) > 250)             { $errors[] = 'The title is too long (250 characters at most).'; }
        if ($content === '')                     { $errors[] = 'Write the text of the news.'; }
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || !strtotime($date)) { $errors[] = 'Choose the publishing date.'; }
        $newImage    = $_FILES['image'] ?? null;
        $hasNewImage = $newImage && ($newImage['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE;
        if ($hasNewImage && $newImage['error'] !== UPLOAD_ERR_OK) { $errors[] = 'Main picture: ' . nw_upload_error((int)$newImage['error']); }
        if (!$id && !$hasNewImage) { $errors[] = 'Choose the main picture.'; }
        if (!$errors && nw_q("SELECT newsID FROM news WHERE newsTitle = ? AND newsID <> ? LIMIT 1", 'si', [$title, $id])) {
            $errors[] = 'Another news item has the same title (they would share one picture). Change the title a little.';
        }
        if (!$errors) {
            if (!is_dir(news_dir()))        { @mkdir(news_dir(), 0755, true); }
            if (!is_dir(news_dir('files'))) { @mkdir(news_dir('files'), 0755, true); }
            $saved = false;
            if ($id) {
                $oldTs   = strtotime((string)$old['newsDate']) ?: time();
                $newDate = date('Y-m-d', $oldTs) === $date ? date('Y-m-d H:i:s', $oldTs) : $date . ' ' . date('H:i:s');
                $saved   = nw_x("UPDATE news SET newsTitle = ?, newsContent = ?, newsDate = ?, newsUpdateDate = ? WHERE newsID = ?", 'ssssi',
                                [$title, $content, $newDate, date('Y-m-d H:i:s'), $id]);
                if ($saved) {
                    $oldTitle = (string)$old['newsTitle'];
                    if ($oldTitle !== $title && !$hasNewImage && function_exists('news_image_path')) {   // the picture's name follows the title
                        $oldPath = news_image_path($oldTitle);
                        if ($oldPath !== '') {
                            nw_delete_main_picture($title);
                            @rename($oldPath, news_dir() . news_img_base($title) . '.' . pathinfo($oldPath, PATHINFO_EXTENSION));
                        }
                    }
                    if ($hasNewImage && $oldTitle !== $title) { nw_delete_main_picture($oldTitle); }
                }
            } else {
                $newDate = $date . ' ' . date('H:i:s');
                if (nw_x("INSERT INTO news (newsTitle, newsContent, newsDate, newsUpdateDate, newsVisits) VALUES (?, ?, ?, ?, ?)", 'ssssi',
                         [$title, $content, $newDate, $newDate, 0])) {
                    $id = (int)(nw_q("SELECT newsID FROM news WHERE newsTitle = ? ORDER BY newsID DESC LIMIT 1", 's', [$title])[0]['newsID'] ?? 0);
                    $saved = $id > 0;
                }
            }
            if (!$saved) {
                $errors[] = 'The news could not be saved in the database. Please try again.';
            } else {
                $notes = [];
                if ($hasNewImage) {
                    $tmpBase = news_dir() . '.upload_' . bin2hex(random_bytes(4));
                    try {
                        $pic = nw_save_picture($newImage['tmp_name'], $tmpBase);
                        nw_delete_main_picture($title);
                        rename($pic, news_dir() . news_img_base($title) . '.' . pathinfo($pic, PATHINFO_EXTENSION));
                    } catch (Exception $ex) { $notes[] = 'Main picture: ' . $ex->getMessage(); }
                }
                foreach ((array)($_POST['del_gallery'] ?? []) as $name) {
                    $name = basename((string)$name);
                    if (preg_match('/^' . $id . '_/', $name) && is_file(news_dir() . $name)) { @unlink(news_dir() . $name); }
                }
                if (!empty($_FILES['gallery']['name'][0])) {
                    foreach ($_FILES['gallery']['tmp_name'] as $k => $tmp) {
                        $orig = (string)$_FILES['gallery']['name'][$k];
                        if ((int)$_FILES['gallery']['error'][$k] !== UPLOAD_ERR_OK) { $notes[] = 'Picture ' . $orig . ': ' . nw_upload_error((int)$_FILES['gallery']['error'][$k]); continue; }
                        try { nw_save_picture($tmp, news_dir() . $id . '_' . date('ymdHis') . $k, 1600, 'jpg'); }
                        catch (Exception $ex) { $notes[] = 'Picture ' . $orig . ': ' . $ex->getMessage(); }
                    }
                }
                foreach ((array)($_POST['del_files'] ?? []) as $name) {
                    $name = basename((string)$name);
                    if (preg_match('/^' . $id . '(\D|$)/', $name) && is_file(news_dir('files') . $name)) { @unlink(news_dir('files') . $name); }
                }
                if (!empty($_FILES['files']['name'][0])) {
                    foreach ($_FILES['files']['tmp_name'] as $k => $tmp) {
                        $orig = (string)$_FILES['files']['name'][$k];
                        if ((int)$_FILES['files']['error'][$k] !== UPLOAD_ERR_OK) { $notes[] = 'Attachment ' . $orig . ': ' . nw_upload_error((int)$_FILES['files']['error'][$k]); continue; }
                        $ext = strtolower(pathinfo($orig, PATHINFO_EXTENSION));
                        if (!in_array($ext, $NW_FILE_TYPES, true)) { $notes[] = 'Attachment ' . $orig . ': this file type is not allowed.'; continue; }
                        $safe = trim(preg_replace('/[^A-Za-z0-9_-]+/', '_', pathinfo($orig, PATHINFO_FILENAME)), '_');
                        if ($safe === '') { $safe = 'file'; }
                        $dest = news_dir('files') . $id . '_' . substr($safe, 0, 60) . '_' . date('His') . $k . '.' . $ext;
                        if (!move_uploaded_file($tmp, $dest)) { $notes[] = 'Attachment ' . $orig . ': could not be saved.'; }
                    }
                }
                auth_log($old ? 'news_edit' : 'news_add', '#' . $id . ' ' . $title);
                $_SESSION['nw_notes'] = $notes;
                nw_go($self . '?edit=' . $id . '&saved=1');
            }
        }
    }
}

/* ---------------------------------------------------------------------------
 * What to show
 * ------------------------------------------------------------------------ */
$view = 'list';
$editRow = null;
if ($NW_READY && (isset($_GET['new']) || isset($_GET['edit']) || $form)) {
    $view = 'form';
    $editId = $form ? (int)$form['id'] : (int)($_GET['edit'] ?? 0);
    if ($editId) {
        $editRow = nw_row($editId);
        if (!$editRow) { nw_go($self); }
    }
    if (!$form) {
        $form = $editRow
            ? ['id' => (int)$editRow['newsID'], 'title' => (string)$editRow['newsTitle'], 'content' => (string)$editRow['newsContent'],
               'date' => date('Y-m-d', strtotime((string)$editRow['newsDate']) ?: time())]
            : ['id' => 0, 'title' => '', 'content' => '', 'date' => date('Y-m-d')];
    }
}
$notes = [];
if (!empty($_SESSION['nw_notes'])) { $notes = $_SESSION['nw_notes']; unset($_SESSION['nw_notes']); }
$list = [];
$fromAnn = [];
if ($NW_READY && $view === 'list') {
    $list = nw_q("SELECT newsID, newsTitle, newsDate, newsVisits FROM news ORDER BY newsDate DESC");
    foreach (nw_q("SELECT newsID FROM announcements WHERE newsID IS NOT NULL") as $r) { $fromAnn[(int)$r['newsID']] = true; }
}
$maxUpload = ini_get('upload_max_filesize');
$hasPic = function (string $t): bool { return function_exists('news_image_path') && news_image_path($t) !== ''; };
$picUrl = function (string $t): string { return function_exists('news_image_url') ? nw_abs(news_image_url($t)) : ''; };
$newsUrl = function (int $id): string { return function_exists('news_url') ? nw_abs(news_url($id)) : 'https://www.egyplasma.com/tools/news.php'; };
$titleHtml = function (string $t): string { return function_exists('news_title_html') ? news_title_html($t) : nw_h($t); };
$titleText = function (string $t): string { return function_exists('news_title_text') ? news_title_text($t) : strip_tags($t); };

auth_head($view === 'list' ? 'News' : ($form['id'] ? 'Edit news' : 'New news'));
?>
<style>
  .nw-bar { display: flex; flex-wrap: wrap; gap: .7rem; align-items: center; margin-bottom: 1rem; }
  .nw-bar input[type=search] { flex: 1 1 260px; width: auto; }
  .nw-rows { overflow: hidden; }
  .nw-row { display: grid; grid-template-columns: 104px minmax(0, 1fr) auto; gap: 1rem; align-items: center; padding: .8rem 1.1rem; }
  .nw-row + .nw-row { border-top: 1px solid #ece6f2; }
  .nw-row:nth-child(even) { background: #fbf9fd; }
  .nw-thumb { width: 104px; aspect-ratio: 16 / 10; overflow: hidden; display: grid; place-items: center; border-radius: 9px; color: rgba(255, 255, 255, .7);
              background: linear-gradient(135deg, #3d0066, #6b2a9e); }
  .nw-thumb img { width: 100%; height: 100%; object-fit: cover; }
  .nw-row .t { display: block; font-weight: 700; color: var(--ink); line-height: 1.45; }
  .nw-row .s { display: flex; flex-wrap: wrap; gap: .3rem .7rem; align-items: center; margin-top: .25rem; font-size: .84rem; color: var(--muted); }
  .nw-acts { display: flex; flex-wrap: wrap; gap: .4rem; justify-content: flex-end; }
  .nw-acts form { margin: 0; }
  .nw-empty { padding: 2.5rem; text-align: center; color: var(--muted); }
  .nw-grid { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 1.2rem; align-items: start; }
  .nw-grid > * { min-width: 0; }
  .nw-side { display: grid; gap: 1.2rem; }
  .nw-row2 { display: grid; grid-template-columns: minmax(0, 1fr) 190px; gap: .9rem; }
  .nw-row2 input[type=date] { width: 100%; height: 44px; padding: 0 .7rem; font: inherit; color: var(--ink); background: #faf7fd; border: 1.5px solid #cfc3dc; border-radius: 10px; }
  .nw-tools { display: flex; flex-wrap: wrap; gap: .35rem; margin: 0 0 .45rem; }
  .nw-tools button { padding: .3rem .7rem; font: inherit; font-size: .84rem; font-weight: 700; color: var(--brand); background: var(--brand-soft); border: 1px solid var(--brand-line);
                     border-radius: 8px; cursor: pointer; }
  .nw-tools button:hover { color: #fff; background: var(--brand); }
  #fContent { min-height: 300px; line-height: 1.8; font-size: 1rem; }
  .nw-pv-title { margin: 0 0 .6rem; font-size: 1.35rem; font-weight: 800; line-height: 1.5; color: var(--ink); }
  .nw-pv-body { font-size: 1rem; line-height: 1.9; overflow-wrap: anywhere; }
  .nw-pv-body img { max-width: 100%; height: auto; }
  .nw-pic { display: grid; place-items: center; aspect-ratio: 16 / 9; margin-bottom: .6rem; overflow: hidden; border-radius: 10px; color: rgba(255, 255, 255, .75);
            background: linear-gradient(135deg, #3d0066, #6b2a9e); }
  .nw-pic img { width: 100%; height: 100%; object-fit: cover; }
  .nw-pic svg { width: 2.4rem; height: 2.4rem; }
  input[type=file] { width: 100%; padding: .55rem; font: inherit; font-size: .88rem; background: #faf7fd; border: 1.5px dashed #c6a8dc; border-radius: 10px; cursor: pointer; }
  .nw-items { display: grid; gap: .4rem; margin: 0 0 .7rem; }
  .nw-item { display: flex; align-items: center; gap: .55rem; padding: .4rem .55rem; font-size: .85rem; background: #faf7fd; border: 1px solid #e4dcec; border-radius: 9px; }
  .nw-item img { width: 52px; height: 38px; object-fit: cover; border-radius: 6px; }
  .nw-item a { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .nw-item label { display: inline-flex; align-items: center; gap: .3rem; color: var(--bad); font-weight: 700; cursor: pointer; white-space: nowrap; }
  .nw-hint { display: block; margin-top: .4rem; font-size: .8rem; color: var(--muted); }
  .nw-actions { display: flex; flex-wrap: wrap; gap: .6rem; margin-top: 1.2rem; }
  @media (max-width: 900px) { .nw-grid { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 640px) {
    .nw-row { grid-template-columns: 76px minmax(0, 1fr); }
    .nw-thumb { width: 76px; }
    .nw-acts { grid-column: 1 / -1; justify-content: flex-start; }
    .nw-row2 { grid-template-columns: minmax(0, 1fr); }
  }
</style>
<main class="page">
<?php if (!$NW_READY): ?>
  <div class="h1"><div><h1>News</h1></div></div>
  <div class="note bad">The news files of www.egyplasma.com (tools/news_lib.php) were not found from this folder, so the news cannot be edited here.
    Use tools/news_admin.php on the main site.</div>

<?php elseif ($view === 'list'): ?>
  <div class="h1"><div><h1>News</h1><p>The news of www.egyplasma.com. Event announcements are on the <a href="announcements.php">Announcements</a> page.</p></div>
    <a class="btn" href="?new=1"><?php echo auth_icon('plus'); ?>Add news</a></div>
  <?php if (isset($_GET['deleted'])): ?><div class="note ok">The news item was deleted, with its pictures and attachments.</div><?php endif; ?>
  <?php if ($errors): ?><div class="note bad"><?php echo nw_h(implode(' ', $errors)); ?></div><?php endif; ?>
  <div class="nw-bar">
    <input type="search" id="q" placeholder="Search by title…" aria-label="Search by title">
    <span class="muted"><span id="nShown"><?php echo count($list); ?></span> news items</span>
    <a class="btn ghost sm" href="https://www.egyplasma.com/tools/news.php" target="_blank" rel="noopener"><?php echo auth_icon('eye'); ?>News page</a>
  </div>
  <div class="card nw-rows" id="rows">
    <?php if (!$list): ?><div class="nw-empty">No news yet.</div><?php endif; ?>
    <?php foreach ($list as $n): $t = (string)$n['newsTitle']; $nid = (int)$n['newsID']; $pic = $hasPic($t); ?>
      <div class="nw-row" data-t="<?php echo nw_h(mb_strtolower($titleText($t))); ?>">
        <span class="nw-thumb"><?php echo $pic ? '<img src="' . nw_h($picUrl($t)) . '" alt="" loading="lazy">' : auth_icon('news'); ?></span>
        <div>
          <span class="t" dir="auto"><?php echo $titleHtml($t); ?></span>
          <span class="s"><span><?php echo nw_h(date('d M Y', strtotime((string)$n['newsDate']) ?: 0)); ?></span>
            <span><?php echo number_format((int)$n['newsVisits']); ?> views</span>
            <?php if (!$pic): ?><span class="chip bad">No picture</span><?php endif; ?>
            <?php if (isset($fromAnn[$nid])): ?><span class="chip gold">From an announcement</span><?php endif; ?></span>
        </div>
        <div class="nw-acts">
          <a class="btn sm" href="?edit=<?php echo $nid; ?>"><?php echo auth_icon('pen'); ?>Edit</a>
          <a class="btn sm ghost" href="<?php echo nw_h($newsUrl($nid)); ?>" target="_blank" rel="noopener"><?php echo auth_icon('eye'); ?>View</a>
          <form method="post" action="<?php echo $self; ?>" onsubmit="return confirm('Delete this news item for good, with its pictures and attachments?');">
            <input type="hidden" name="action" value="delete"><input type="hidden" name="csrf" value="<?php echo nw_h(auth_csrf()); ?>">
            <input type="hidden" name="id" value="<?php echo $nid; ?>">
            <button class="btn sm bad" type="submit">Delete</button>
          </form>
        </div>
      </div>
    <?php endforeach; ?>
  </div>
  <script>
    (function () {
      var q = document.getElementById('q'); if (!q) return;
      q.addEventListener('input', function () {
        var t = q.value.trim().toLowerCase(), n = 0;
        document.querySelectorAll('#rows .nw-row').forEach(function (r) { var ok = !t || r.getAttribute('data-t').indexOf(t) !== -1; r.style.display = ok ? '' : 'none'; if (ok) n++; });
        document.getElementById('nShown').textContent = n;
      });
    })();
  </script>

<?php else:
  $fid = (int)$form['id'];
  $curPic = $fid && $editRow && $hasPic((string)$editRow['newsTitle']);
  $gal = $fid && function_exists('news_gallery') ? news_gallery($fid) : [];
  $att = $fid && function_exists('news_attachments') ? news_attachments($fid) : [];
?>
  <p style="margin:0 0 .5rem"><a href="<?php echo $self; ?>">&larr; All news</a></p>
  <div class="h1"><div><h1><?php echo $fid ? 'Edit news' : 'Add news'; ?></h1><p>Arabic or English: the text keeps its direction by itself.</p></div></div>
  <?php if (isset($_GET['saved'])): ?><div class="note ok">Saved ✓ <a href="<?php echo nw_h($newsUrl($fid)); ?>" target="_blank" rel="noopener" style="margin-left:.4rem">View the news</a></div><?php endif; ?>
  <?php if ($notes): ?><div class="note warn"><div>The news was saved, but:<ul style="margin:.3rem 0 0;padding-left:1.1rem"><?php foreach ($notes as $nt) echo '<li>' . nw_h($nt) . '</li>'; ?></ul></div></div><?php endif; ?>
  <?php if ($errors): ?><div class="note bad"><div>Not saved:<ul style="margin:.3rem 0 0;padding-left:1.1rem"><?php foreach ($errors as $er) echo '<li>' . nw_h($er) . '</li>'; ?></ul></div></div><?php endif; ?>
  <form method="post" action="<?php echo $self; ?>" enctype="multipart/form-data" id="newsForm">
    <input type="hidden" name="action" value="save">
    <input type="hidden" name="csrf" value="<?php echo nw_h(auth_csrf()); ?>">
    <input type="hidden" name="id" value="<?php echo $fid; ?>">
    <div class="nw-grid">
      <div>
        <div class="card"><div class="card-b">
          <div class="nw-row2">
            <label class="f"><span>Title</span><input type="text" name="title" id="fTitle" dir="auto" maxlength="250" required value="<?php echo nw_h($form['title']); ?>"></label>
            <label class="f"><span>Publishing date</span><input type="date" name="date" required value="<?php echo nw_h($form['date']); ?>"></label>
          </div>
          <label class="f" style="margin-bottom:.4rem" for="fContent"><span>Text</span></label>
          <div class="nw-tools" role="toolbar" aria-label="Formatting">
            <button type="button" data-wrap="b">Bold</button>
            <button type="button" data-wrap="link" title="Select the words first; with nothing selected the address itself becomes the link">Link</button>
            <button type="button" data-wrap="red">Red</button>
            <button type="button" data-wrap="bdi">English inside Arabic</button>
          </div>
          <textarea name="content" id="fContent" dir="auto" required><?php echo nw_h($form['content']); ?></textarea>
          <span class="nw-hint">Write the text normally: every new line stays a new line. Links that start with https:// become clickable.</span>
        </div></div>
        <div class="card" style="margin-top:1.2rem"><div class="card-b">
          <div class="muted" style="font-size:.8rem;margin-bottom:.5rem">PREVIEW</div>
          <div class="nw-pv-title" id="pvTitle" dir="auto"></div>
          <div class="nw-pv-body" id="pvBody" dir="auto"></div>
        </div></div>
      </div>
      <div class="nw-side">
        <div class="card"><div class="card-h"><h2>Main picture</h2></div><div class="card-b">
          <div class="nw-pic" id="picBox"><?php echo $curPic ? '<img src="' . nw_h($picUrl((string)$editRow['newsTitle'])) . '?v=' . time() . '" alt="">' : auth_icon('news'); ?></div>
          <input type="file" name="image" id="fImage" accept="image/jpeg,image/png,image/webp,image/gif" <?php echo $fid ? '' : 'required'; ?> aria-label="Main picture">
          <span class="nw-hint"><?php echo $fid ? 'Choose a picture only to change it. ' : ''; ?>Saved with the right name (PNG) and made smaller. A wide picture is best (for example 1200 × 675).</span>
        </div></div>
        <div class="card"><div class="card-h"><h2>More pictures</h2><span class="chip muted">optional</span></div><div class="card-b">
          <?php if ($gal): ?><div class="nw-items"><?php foreach ($gal as $g): ?>
            <div class="nw-item"><img src="<?php echo nw_h(nw_abs((string)$g['url'])); ?>" alt=""><a href="<?php echo nw_h(nw_abs((string)$g['url'])); ?>" target="_blank" rel="noopener"><?php echo nw_h($g['name']); ?></a>
              <label><input type="checkbox" name="del_gallery[]" value="<?php echo nw_h($g['name']); ?>">Delete</label></div>
          <?php endforeach; ?></div><?php endif; ?>
          <input type="file" name="gallery[]" multiple accept="image/jpeg,image/png,image/webp,image/gif" aria-label="More pictures">
          <span class="nw-hint">Shown under the news; visitors can open them large.</span>
        </div></div>
        <div class="card"><div class="card-h"><h2>Attachments</h2><span class="chip muted">optional</span></div><div class="card-b">
          <?php if ($att): ?><div class="nw-items"><?php foreach ($att as $f): ?>
            <div class="nw-item"><a href="<?php echo nw_h(nw_abs((string)$f['url'])); ?>" target="_blank" rel="noopener"><?php echo nw_h($f['name']); ?></a>
              <label><input type="checkbox" name="del_files[]" value="<?php echo nw_h($f['name']); ?>">Delete</label></div>
          <?php endforeach; ?></div><?php endif; ?>
          <input type="file" name="files[]" multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.zip,.rar,.jpg,.jpeg,.png" aria-label="Attachments">
          <span class="nw-hint">PDF, Word, PowerPoint, Excel or pictures. Largest file the server takes: <?php echo nw_h($maxUpload); ?>.</span>
        </div></div>
      </div>
    </div>
    <div class="nw-actions">
      <button class="btn" type="submit"><?php echo $fid ? 'Save the changes' : 'Publish the news'; ?></button>
      <?php if ($fid): ?><a class="btn ghost" href="<?php echo nw_h($newsUrl($fid)); ?>" target="_blank" rel="noopener"><?php echo auth_icon('eye'); ?>View</a><?php endif; ?>
      <a class="btn ghost" href="<?php echo $self; ?>">Cancel</a>
    </div>
  </form>
  <script>
    (function () {
      var t = document.getElementById('fTitle'), c = document.getElementById('fContent');
      var pt = document.getElementById('pvTitle'), pb = document.getElementById('pvBody');
      function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
      function update() {
        pt.innerHTML = esc(t.value).replace(/&lt;(\/?)bdi&gt;/gi, '<$1bdi>');
        var v = c.value;
        if (!/<(p|br|div|ul|ol|table|h[1-6])\b/i.test(v)) v = v.replace(/\n/g, '<br>');
        pb.innerHTML = v;                      // the staff member's own text, shown as the news page shows it
      }
      t.addEventListener('input', update); c.addEventListener('input', update); update();
      document.querySelectorAll('.nw-tools [data-wrap]').forEach(function (b) {
        b.addEventListener('click', function () {
          var s = c.selectionStart, e = c.selectionEnd, picked = c.value.slice(s, e), sel = picked || 'text', kind = b.getAttribute('data-wrap'), out;
          if (kind === 'b') out = '<b>' + sel + '</b>';
          else if (kind === 'red') out = '<span style="color:#c0141a">' + sel + '</span>';
          else if (kind === 'bdi') out = '<bdi>' + sel + '</bdi>';
          else {
            var url = prompt('Paste the address of the page:', '');
            if (!url) return;
            url = url.trim().replace(/^(https?:\/\/)+/i, function (m) { return /^https:/i.test(m) ? 'https://' : 'http://'; });   // "https://https://…" -> "https://…"
            if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
            if (/<|>/.test(sel)) { alert('Select plain text only (not text that already has a link).'); return; }
            // nothing selected: the address itself is the text of the link
            out = '<a href="' + url.replace(/"/g, '%22') + '" target="_blank">' + (picked.trim() ? picked : url) + '</a>';
          }
          c.setRangeText(out, s, e, 'end'); c.focus(); update();
        });
      });
      var f = document.getElementById('fImage'), box = document.getElementById('picBox');
      f.addEventListener('change', function () {
        if (!f.files || !f.files[0]) return;
        var r = new FileReader();
        r.onload = function () { box.innerHTML = '<img src="' + r.result + '" alt="">'; };
        r.readAsDataURL(f.files[0]);
      });
    })();
  </script>
<?php endif; ?>
</main>
<?php auth_foot(); ?>
