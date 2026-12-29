<?php
declare(strict_types=1);

require_once __DIR__ . '/includes/db.php';
start_admin_session();

$db = get_db();
$flash = '';
$flashType = 'ok';

// Logout
if (isset($_GET['logout'])) {
    session_destroy();
    header('Location: admin.php');
    exit;
}

// Login POST
if ($_SERVER['REQUEST_METHOD'] === 'POST' && ($_POST['action'] ?? '') === 'login') {
    if (!verify_csrf($_POST['csrf'] ?? null)) {
        $flash = 'Xavfsizlik tokeni noto‘g‘ri. Sahifani yangilang.';
        $flashType = 'err';
    } else {
        $pass = (string)($_POST['password'] ?? '');
        $hash = get_setting('admin_pass_hash');
        if (password_verify($pass, $hash)) {
            session_regenerate_id(true);
            $_SESSION['admin_auth'] = true;
            header('Location: admin.php');
            exit;
        }
        $flash = 'Parol noto‘g‘ri. Qaytadan urinib ko‘ring.';
        $flashType = 'err';
    }
}

// Authenticated actions
if (is_admin_logged_in() && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $action = (string)($_POST['action'] ?? '');

    if (!verify_csrf($_POST['csrf'] ?? null)) {
        $flash = 'Xavfsizlik tokeni eskirgan. Sahifani yangilang.';
        $flashType = 'err';
    } elseif ($action === 'upload') {
        if (!isset($_FILES['photo']) || $_FILES['photo']['error'] !== UPLOAD_ERR_OK) {
            $errCode = $_FILES['photo']['error'] ?? -1;
            $flash = "Rasm yuklashda xatolik yuz berdi (kod: {$errCode}).";
            $flashType = 'err';
        } else {
            $file = $_FILES['photo'];
            $maxBytes = 10 * 1024 * 1024;
            if ($file['size'] <= 0 || $file['size'] > $maxBytes) {
                $flash = 'Fayl hajmi 10 MB dan oshmasligi kerak.';
                $flashType = 'err';
            } else {
                $finfo = new finfo(FILEINFO_MIME_TYPE);
                $mime = $finfo->file($file['tmp_name']) ?: '';
                $allowed = [
                    'image/jpeg' => 'jpg',
                    'image/png' => 'png',
                    'image/webp' => 'webp',
                ];
                if (!isset($allowed[$mime])) {
                    $flash = 'Faqat JPG, PNG yoki WEBP formatidagi rasmlar qabul qilinadi.';
                    $flashType = 'err';
                } else {
                    $ext = $allowed[$mime];
                    $newName = 'portrait_' . date('Ymd_His') . '_' . bin2hex(random_bytes(5)) . '.' . $ext;
                    $dest = UPLOAD_DIR . '/' . $newName;
                    if (move_uploaded_file($file['tmp_name'], $dest)) {
                        $orig = substr(basename((string)$file['name']), 0, 120);
                        $db->beginTransaction();
                        $db->exec('UPDATE portraits SET is_active = 0');
                        $stmt = $db->prepare('INSERT INTO portraits (filename, original_name, is_active) VALUES (:f, :o, 1)');
                        $stmt->execute([':f' => $newName, ':o' => $orig]);
                        $db->commit();

                        if (isset($_POST['caption']) && trim((string)$_POST['caption']) !== '') {
                            set_setting('caption', substr(trim((string)$_POST['caption']), 0, 120));
                        }
                        $flash = 'Rasm muvaffaqiyatli yuklandi va vodiy sahifasida faollashtirildi!';
                        $flashType = 'ok';
                    } else {
                        $flash = 'Rasmni serverga saqlab bo‘lmadi.';
                        $flashType = 'err';
                    }
                }
            }
        }
    } elseif ($action === 'activate') {
        $id = (int)($_POST['id'] ?? 0);
        $stmt = $db->prepare('SELECT id FROM portraits WHERE id = :id');
        $stmt->execute([':id' => $id]);
        if ($stmt->fetch()) {
            $db->beginTransaction();
            $db->exec('UPDATE portraits SET is_active = 0');
            $u = $db->prepare('UPDATE portraits SET is_active = 1 WHERE id = :id');
            $u->execute([':id' => $id]);
            $db->commit();
            $flash = 'Tanlangan rasm vodiy sahifasiga qo‘yildi!';
        }
    } elseif ($action === 'clear_active') {
        $db->exec('UPDATE portraits SET is_active = 0');
        $flash = 'Rasm o‘rni bo‘sh qoldirildi.';
    } elseif ($action === 'delete') {
        $id = (int)($_POST['id'] ?? 0);
        $stmt = $db->prepare('SELECT filename FROM portraits WHERE id = :id');
        $stmt->execute([':id' => $id]);
        $row = $stmt->fetch();
        if ($row) {
            $path = UPLOAD_DIR . '/' . basename((string)$row['filename']);
            if (is_file($path)) {
                @unlink($path);
            }
            $d = $db->prepare('DELETE FROM portraits WHERE id = :id');
            $d->execute([':id' => $id]);
            $flash = 'Rasm butunlay o‘chirildi.';
        }
    } elseif ($action === 'save_caption') {
        $cap = substr(trim((string)($_POST['caption'] ?? '')), 0, 120);
        set_setting('caption', $cap === '' ? DEFAULT_CAPTION : $cap);
        $flash = 'Izoh matni yangilandi!';
    } elseif ($action === 'change_password') {
        $newPass = (string)($_POST['new_password'] ?? '');
        if (strlen($newPass) < 4) {
            $flash = 'Yangi parol kamida 4 ta belgidan iborat bo‘lsin.';
            $flashType = 'err';
        } else {
            set_setting('admin_pass_hash', password_hash($newPass, PASSWORD_DEFAULT));
            $flash = 'Admin paroli muvaffaqiyatli o‘zgartirildi!';
        }
    }
}

$active = get_active_portrait();
$portraits = is_admin_logged_in()
    ? $db->query('SELECT * FROM portraits ORDER BY id DESC')->fetchAll()
    : [];
$token = csrf_token();
?>
<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>Admin Panel — Vodiy Suratlari</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,400&family=Inter:wght@400;500;600&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg1: #1c1324;
      --bg2: #341d34;
      --card: rgba(255, 245, 250, 0.065);
      --border: rgba(255, 210, 228, 0.18);
      --text: #fff7fa;
      --muted: rgba(255, 232, 242, 0.68);
      --pink: #f49ab9;
      --pink-bg: rgba(244, 154, 185, 0.22);
      --gold: #ffcf82;
      --danger: #ff7e92;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      font-family: "Inter", system-ui, -apple-system, sans-serif;
      color: var(--text);
      background:
        radial-gradient(circle at 20% 10%, rgba(255, 168, 120, 0.18), transparent 45%),
        radial-gradient(circle at 80% 25%, rgba(210, 120, 190, 0.22), transparent 48%),
        linear-gradient(160deg, var(--bg1) 0%, var(--bg2) 55%, #16111e 100%);
      padding: 24px 16px 64px;
    }
    .wrap { max-width: 980px; margin: 0 auto; }
    header {
      display: flex; align-items: center; justify-content: space-between;
      flex-wrap: wrap; gap: 14px; margin-bottom: 24px;
    }
    .brand h1 {
      font-family: "Cormorant Garamond", Georgia, serif;
      font-size: clamp(26px, 3.2vw, 36px); font-weight: 600;
      letter-spacing: 0.01em;
    }
    .brand p { font-size: 13px; color: var(--muted); margin-top: 2px; }
    .nav-links { display: flex; flex-wrap: wrap; gap: 8px; }
    .btn, button.btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      padding: 9px 15px; border-radius: 999px;
      border: 1px solid var(--border); background: var(--card);
      color: var(--text); text-decoration: none; font-size: 13px; font-weight: 500;
      cursor: pointer; transition: background 0.18s, border-color 0.18s, transform 0.12s;
    }
    .btn:hover { background: rgba(255, 230, 240, 0.14); border-color: rgba(255, 200, 224, 0.42); }
    .btn:active { transform: scale(0.97); }
    .btn-primary {
      background: var(--pink-bg); border-color: rgba(255, 188, 214, 0.56); color: #fff4f8;
    }
    .btn-primary:hover { background: rgba(244, 154, 185, 0.36); }
    .btn-danger {
      background: rgba(255, 100, 125, 0.14); border-color: rgba(255, 120, 145, 0.36); color: #ffc8d1;
    }
    .btn-danger:hover { background: rgba(255, 100, 125, 0.28); }
    .card {
      background: var(--card); border: 1px solid var(--border);
      backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
      border-radius: 20px; padding: 20px; margin-bottom: 18px;
      box-shadow: 0 18px 46px rgba(0, 0, 0, 0.28);
    }
    .card h2 {
      font-family: "Cormorant Garamond", Georgia, serif;
      font-size: 24px; font-weight: 600; margin-bottom: 12px;
    }
    .flash {
      padding: 11px 16px; border-radius: 14px; margin-bottom: 18px;
      font-size: 13.5px; border: 1px solid rgba(130, 235, 190, 0.38);
      background: rgba(56, 178, 126, 0.18); color: #d6ffea;
    }
    .flash.err {
      border-color: rgba(255, 125, 145, 0.48);
      background: rgba(220, 72, 96, 0.2); color: #ffd9df;
    }
    .grid-2 { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 18px; }
    @media (max-width: 760px) {
      .grid-2 { grid-template-columns: 1fr; }
      body { padding: 16px 12px calc(48px + env(safe-area-inset-bottom)); }
      .card { padding: 16px 14px; border-radius: 16px; }
      input[type="text"], input[type="password"] { font-size: 16px; }
      .gallery { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; }
      .nav-links { width: 100%; }
      .nav-links .btn { flex: 1; padding: 8px 10px; font-size: 12.5px; }
    }

    .dropzone {
      border: 1.5px dashed rgba(255, 200, 224, 0.45);
      border-radius: 16px; padding: 26px 18px; text-align: center;
      background: rgba(255, 255, 255, 0.03);
      cursor: pointer; transition: border-color 0.2s, background 0.2s;
      display: block;
    }
    .dropzone:hover, .dropzone.drag {
      border-color: var(--gold); background: rgba(255, 207, 130, 0.08);
    }
    .dropzone input[type="file"] { display: none; }
    .dz-title { font-size: 15px; font-weight: 500; margin-bottom: 4px; }
    .dz-sub { font-size: 12px; color: var(--muted); }
    #preview-local {
      max-width: 100%; max-height: 220px; border-radius: 12px;
      margin: 12px auto 0; display: none; object-fit: cover;
      border: 1px solid rgba(255, 220, 232, 0.3);
    }
    label.field { display: block; font-size: 12px; color: var(--muted); margin: 14px 0 6px; }
    input[type="text"], input[type="password"] {
      width: 100%; padding: 10px 13px; border-radius: 12px;
      border: 1px solid var(--border); background: rgba(0, 0, 0, 0.26);
      color: var(--text); font-size: 14px; outline: none;
    }
    input[type="text"]:focus, input[type="password"]:focus {
      border-color: rgba(255, 194, 218, 0.65);
    }
    .active-preview {
      aspect-ratio: 4/3; border-radius: 16px; overflow: hidden;
      background:
        radial-gradient(circle at 50% 35%, rgba(255, 198, 135, 0.24), transparent 55%),
        linear-gradient(180deg, #4b2b4a 0%, #24192d 100%);
      border: 1px solid var(--border);
      display: grid; place-items: center; position: relative;
    }
    .active-preview img {
      width: 100%; height: 100%; object-fit: cover;
      mask-image: radial-gradient(ellipse 68% 72% at 50% 48%, #000 55%, transparent 100%);
      -webkit-mask-image: radial-gradient(ellipse 68% 72% at 50% 48%, #000 55%, transparent 100%);
    }
    .empty-slot {
      text-align: center; padding: 20px; color: var(--muted); font-size: 13px;
    }
    .empty-slot strong { display: block; color: var(--text); font-size: 15px; margin-bottom: 4px; }
    .cap-preview {
      position: absolute; bottom: 10px; left: 12px; right: 12px; text-align: center;
      font-family: "Cormorant Garamond", Georgia, serif; font-style: italic;
      font-size: 16px; color: rgba(255, 248, 242, 0.92);
      text-shadow: 0 2px 10px rgba(0, 0, 0, 0.65);
    }
    .gallery {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 14px;
    }
    .g-item {
      border-radius: 14px; overflow: hidden; border: 1px solid var(--border);
      background: rgba(0, 0, 0, 0.22); display: flex; flex-direction: column;
    }
    .g-item.is-active { border-color: var(--gold); box-shadow: 0 0 20px rgba(255, 207, 130, 0.22); }
    .g-item img { width: 100%; height: 150px; object-fit: cover; }
    .g-meta { padding: 9px 10px; font-size: 11.5px; color: var(--muted); flex: 1; }
    .g-meta .badge {
      display: inline-block; padding: 2px 8px; border-radius: 999px;
      background: rgba(255, 207, 130, 0.22); color: var(--gold);
      font-size: 10.5px; font-weight: 600; margin-bottom: 4px;
    }
    .g-actions { display: flex; gap: 6px; padding: 0 10px 10px; }
    .g-actions form { flex: 1; }
    .g-actions button { width: 100%; padding: 6px 8px; font-size: 11.5px; }
    .login-box { max-width: 400px; margin: 72px auto; }
    .hint { font-size: 12px; color: var(--muted); margin-top: 10px; line-height: 1.45; }
    .hint code {
      background: rgba(255, 255, 255, 0.1); padding: 2px 6px; border-radius: 6px; color: var(--gold);
    }
    .row-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="brand">
        <h1>Vodiy Admin Paneli</h1>
        <p>SQLite baza orqali qizning rasmi va yozuvini boshqarish</p>
      </div>
      <div class="nav-links">
        <a class="btn" href="index.html">Gul bog‘i</a>
        <a class="btn btn-primary" href="valley.php">Vodiyni ko‘rish →</a>
        <?php if (is_admin_logged_in()): ?>
          <a class="btn" href="admin.php?logout=1">Chiqish</a>
        <?php endif; ?>
      </div>
    </header>

    <?php if ($flash !== ''): ?>
      <div class="flash <?= $flashType === 'err' ? 'err' : '' ?>"><?= h($flash) ?></div>
    <?php endif; ?>

    <?php if (!is_admin_logged_in()): ?>
      <div class="card login-box">
        <h2>Kirish</h2>
        <form method="post">
          <input type="hidden" name="csrf" value="<?= h($token) ?>" />
          <input type="hidden" name="action" value="login" />
          <label class="field" for="password">Admin paroli</label>
          <input id="password" name="password" type="password" placeholder="Parolni kiriting" required autofocus />
          <div class="row-actions">
            <button type="submit" class="btn btn-primary" style="width:100%">Kirish</button>
          </div>
        </form>
      </div>
    <?php else: ?>
      <div class="grid-2">
        <!-- Upload Card -->
        <div class="card">
          <h2>Yangi surat yuklash</h2>
          <form method="post" enctype="multipart/form-data">
            <input type="hidden" name="csrf" value="<?= h($token) ?>" />
            <input type="hidden" name="action" value="upload" />

            <label class="dropzone" id="dropzone">
              <input id="photo-input" type="file" name="photo" accept="image/jpeg,image/png,image/webp" required />
              <div class="dz-title">Suratni shu yerga tashlang yoki tanlang</div>
              <div class="dz-sub">JPG, PNG yoki WEBP · maksimum 10 MB</div>
              <img id="preview-local" alt="Tanlangan surat" />
            </label>

            <label class="field" for="up-caption">Vodiy ostidagi yozuv (ixtiyoriy)</label>
            <input id="up-caption" type="text" name="caption" maxlength="120" value="<?= h($active['caption']) ?>" />

            <div class="row-actions">
              <button type="submit" class="btn btn-primary">Yuklash va Vodiyda ko‘rsatish</button>
            </div>
          </form>
        </div>

        <!-- Active Preview Card -->
        <div class="card">
          <h2>Hozir vodiyda ko‘rinayotgan surat</h2>
          <div class="active-preview">
            <?php if ($active['has_photo']): ?>
              <img src="<?= h($active['url']) ?>" alt="Faol surat" />
            <?php else: ?>
              <div class="empty-slot">
                <strong>Rasm o‘rni bo‘sh</strong>
                Chap tomondan istalgan surat yuklang — u darhol osmon va daryo aksida paydo bo‘ladi.
              </div>
            <?php endif; ?>
            <div class="cap-preview"><?= h($active['caption']) ?></div>
          </div>

          <div class="row-actions">
            <a class="btn btn-primary" href="valley.php">Vodiyda ochish</a>
            <?php if ($active['has_photo']): ?>
              <form method="post" style="margin:0">
                <input type="hidden" name="csrf" value="<?= h($token) ?>" />
                <input type="hidden" name="action" value="clear_active" />
                <button type="submit" class="btn">Bo‘sh qoldirish</button>
              </form>
            <?php endif; ?>
          </div>

          <form method="post" style="margin-top:14px">
            <input type="hidden" name="csrf" value="<?= h($token) ?>" />
            <input type="hidden" name="action" value="save_caption" />
            <label class="field" for="cap-only">Faqat yozuvni o‘zgartirish</label>
            <div style="display:flex;gap:8px">
              <input id="cap-only" type="text" name="caption" maxlength="120" value="<?= h($active['caption']) ?>" />
              <button type="submit" class="btn">Saqlash</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Gallery -->
      <div class="card">
        <h2>Yuklangan suratlar bazasi (<?= count($portraits) ?> ta)</h2>
        <?php if (empty($portraits)): ?>
          <p class="hint">Hozircha surat yuklanmagan. Yuqoridagi forma orqali birinchi suratni qo‘shing.</p>
        <?php else: ?>
          <div class="gallery">
            <?php foreach ($portraits as $p): ?>
              <?php
                $fn = basename((string)$p['filename']);
                $isAct = (int)$p['is_active'] === 1;
              ?>
              <div class="g-item <?= $isAct ? 'is-active' : '' ?>">
                <img src="./uploads/<?= h(rawurlencode($fn)) ?>" alt="<?= h((string)$p['original_name']) ?>" />
                <div class="g-meta">
                  <?php if ($isAct): ?><span class="badge">Faol</span><br /><?php endif; ?>
                  <div style="word-break:break-all;color:#fff"><?= h((string)$p['original_name'] ?: $fn) ?></div>
                  <div><?= h((string)$p['created_at']) ?></div>
                </div>
                <div class="g-actions">
                  <?php if (!$isAct): ?>
                    <form method="post">
                      <input type="hidden" name="csrf" value="<?= h($token) ?>" />
                      <input type="hidden" name="action" value="activate" />
                      <input type="hidden" name="id" value="<?= (int)$p['id'] ?>" />
                      <button type="submit" class="btn btn-primary">Tanlash</button>
                    </form>
                  <?php endif; ?>
                  <form method="post" onsubmit="return confirm('Bu suratni o‘chirasizmi?')">
                    <input type="hidden" name="csrf" value="<?= h($token) ?>" />
                    <input type="hidden" name="action" value="delete" />
                    <input type="hidden" name="id" value="<?= (int)$p['id'] ?>" />
                    <button type="submit" class="btn btn-danger">O‘chirish</button>
                  </form>
                </div>
              </div>
            <?php endforeach; ?>
          </div>
        <?php endif; ?>
      </div>

      <!-- Password Change -->
      <div class="card">
        <h2>Admin parolini o‘zgartirish</h2>
        <form method="post" style="display:flex;flex-wrap:wrap;gap:10px;align-items:end;max-width:480px">
          <input type="hidden" name="csrf" value="<?= h($token) ?>" />
          <input type="hidden" name="action" value="change_password" />
          <div style="flex:1;min-width:200px">
            <label class="field" for="new_password" style="margin-top:0">Yangi parol</label>
            <input id="new_password" name="new_password" type="password" minlength="4" placeholder="Kamida 4 ta belgi" required />
          </div>
          <button type="submit" class="btn">Yangilash</button>
        </form>
      </div>
    <?php endif; ?>
  </div>

  <script>
    const input = document.getElementById('photo-input');
    const preview = document.getElementById('preview-local');
    const dz = document.getElementById('dropzone');
    if (input && preview && dz) {
      const showFile = (file) => {
        if (!file || !file.type.startsWith('image/')) return;
        const url = URL.createObjectURL(file);
        preview.src = url;
        preview.style.display = 'block';
      };
      input.addEventListener('change', () => showFile(input.files[0]));
      ['dragenter', 'dragover'].forEach((ev) =>
        dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); })
      );
      ['dragleave', 'drop'].forEach((ev) =>
        dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); })
      );
      dz.addEventListener('drop', (e) => {
        if (e.dataTransfer?.files?.length) {
          input.files = e.dataTransfer.files;
          showFile(e.dataTransfer.files[0]);
        }
      });
    }
  </script>
</body>
</html>
