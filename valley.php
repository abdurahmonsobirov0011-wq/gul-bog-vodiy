<?php
declare(strict_types=1);
require_once __DIR__ . '/includes/db.php';
$portrait = get_active_portrait();
?>
<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
  <title>Tog‘li Vodiy — Mening Bog‘im</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,400;1,500&family=Inter:wght@400;500;600&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="valley.css" />
  <script type="importmap">
    {
      "imports": {
        "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
        "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"
      }
    }
  </script>
</head>
<body>
  <canvas id="scene"></canvas>
  <div id="dive-veil" class="dive-veil" aria-hidden="true"></div>
  <audio id="bg-audio" src="./assets/valley_audio.mp3" loop preload="auto"></audio>

  <div id="loader" class="loader">
    <div class="loader-inner">
      <div class="loader-lantern"></div>
      <p class="loader-text">vodiy ochilmoqda...</p>
    </div>
  </div>

  <!-- Top Bar -->
  <header class="topbar">
    <div class="top-left">
      <a href="index.html" class="top-chip" title="Oldingi sahifa — Gul bog‘i">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
          <path d="M19 12H5"></path>
          <path d="M11 19l-7-7 7-7"></path>
        </svg>
        <span>Oldingisi</span>
      </a>
      <div class="brand">
        <span class="brand-title">Tog‘li Vodiy</span>
        <span class="brand-sub">nurli ko‘zgu daryo</span>
      </div>
    </div>

    <div class="top-right">
      <a href="admin.php" class="top-chip admin-chip" title="Admin panel — rasm yuklash">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="3"></rect>
          <circle cx="8.5" cy="8.5" r="1.5"></circle>
          <polyline points="21 15 16 10 5 21"></polyline>
        </svg>
        <span>Admin</span>
      </a>
      <button id="btn-toggle-panel" class="top-chip" title="Panelni yashirish/ko‘rsatish">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
          <line x1="4" y1="7" x2="20" y2="7"></line>
          <line x1="4" y1="12" x2="20" y2="12"></line>
          <line x1="4" y1="17" x2="20" y2="17"></line>
        </svg>
        <span>Panel</span>
      </button>
    </div>
  </header>

  <!-- Subtle empty-slot hint ONLY when no photo is uploaded yet -->
  <a id="empty-slot-badge" href="admin.php" class="empty-slot-badge" <?= $portrait['has_photo'] ? 'hidden' : '' ?>>
    Surat o‘rni bo‘sh · <span>Admin paneldan rasm yuklang</span>
  </a>

  <!-- Poetic Caption (editable in admin panel) -->
  <div id="valley-caption" class="valley-caption"><?= htmlspecialchars($portrait['caption'], ENT_QUOTES, 'UTF-8') ?></div>

  <!-- Interactive Bottom Dock -->
  <section id="control-dock" class="control-dock" aria-label="Vodiy boshqaruvi">
    <div class="dock-group time-group">
      <div class="preset-row">
        <button type="button" class="pill-btn" data-tod="0.08">Oltin</button>
        <button type="button" class="pill-btn active" data-tod="0.46">Botish</button>
        <button type="button" class="pill-btn" data-tod="0.92">Tun</button>
      </div>
      <input id="time-slider" type="range" min="0" max="1000" value="460" aria-label="Kun vaqti" />
    </div>

    <div class="dock-sep"></div>

    <div class="dock-actions">
      <button type="button" id="btn-lanterns" class="act-btn active" title="Fonarlar">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
          <path d="M9 2h6l1 3H8l1-3zm-2 5h10l1 9a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3l1-9zm2 14h6v1H9v-1z"></path>
        </svg>
        <span>Fonarlar</span>
      </button>

      <button type="button" id="btn-butterflies" class="act-btn active" title="Kapalaklar va yaproqlar">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
          <path d="M12 2l2.1 5.9L20 10l-5.9 2.1L12 18l-2.1-5.9L4 10l5.9-2.1L12 2z"></path>
        </svg>
        <span>Kapalaklar</span>
      </button>

      <button type="button" id="btn-dive" class="act-btn" title="Daryo ostiga sho‘ng‘ib Koi baliqlarni ko‘rish">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M2 12s3-5 10-5 10 5 10 5-3 5-10 5-10-5-10-5z"></path>
          <path d="M2 19c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0"></path>
        </svg>
        <span>Sho‘ng‘ish</span>
      </button>

      <button type="button" id="btn-reveal" class="act-btn" title="Nurdan surat yig‘ilishi effekti">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
          <circle cx="12" cy="12" r="4"></circle>
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>
        </svg>
        <span>Nur effekti</span>
      </button>

      <button type="button" id="btn-tour" class="act-btn" title="Ixtiyoriy sekin sayohat">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
          <path d="M7 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8A.8.8 0 0 0 7 5.2z"></path>
        </svg>
        <span>Sayohat</span>
      </button>

      <button type="button" id="btn-music" class="act-btn" title="Musiqani yoqish/o‘chirish (M)">
        <svg id="svg-sound-on" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="display:none">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
        </svg>
        <svg id="svg-sound-off" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
          <line x1="23" y1="9" x2="17" y2="15"></line>
          <line x1="17" y1="9" x2="23" y2="15"></line>
        </svg>
        <span>Musiqa</span>
      </button>

      <button type="button" id="btn-reset" class="act-btn icon-only" title="Boshlang‘ich nuqtaga qaytish" aria-label="Qaytish">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path>
          <path d="M3 3v5h5"></path>
        </svg>
      </button>
    </div>
  </section>

  <script>
    window.VALLEY_INIT = <?= json_encode($portrait, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?>;
  </script>
  <script type="module" src="valley.js"></script>
</body>
</html>
