<?php
declare(strict_types=1);

const DATA_DIR = __DIR__ . '/../data';
const DB_PATH = DATA_DIR . '/garden.sqlite';
const UPLOAD_DIR = __DIR__ . '/../uploads';
const DEFAULT_CAPTION = 'every light in this valley was waiting for you';
const DEFAULT_ADMIN_PASS_HASH = '$2y$12$qBUZO3UItzU/bUJlTFA05eHH3KktHk7lqZ8mzzbFnExhl2EwOGW3a';

function ensure_dirs(): void {
    if (!is_dir(DATA_DIR)) {
        mkdir(DATA_DIR, 0755, true);
    }
    if (!is_dir(UPLOAD_DIR)) {
        mkdir(UPLOAD_DIR, 0755, true);
    }
}

function get_db(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    ensure_dirs();
    $pdo = new PDO('sqlite:' . DB_PATH, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA journal_mode = WAL;');
    $pdo->exec('PRAGMA foreign_keys = ON;');

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS portraits (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            filename TEXT NOT NULL,
            original_name TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    ");

    // Seed default settings once (never store plaintext password in source)
    $envPass = getenv('ADMIN_PASSWORD');
    $initHash = ($envPass !== false && $envPass !== '')
        ? password_hash($envPass, PASSWORD_DEFAULT)
        : DEFAULT_ADMIN_PASS_HASH;
    $defaults = [
        'caption' => DEFAULT_CAPTION,
        'admin_pass_hash' => $initHash,
    ];
    $stmt = $pdo->prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (:k, :v)');
    foreach ($defaults as $k => $v) {
        $stmt->execute([':k' => $k, ':v' => $v]);
    }

    return $pdo;
}

function get_setting(string $key, string $fallback = ''): string {
    $db = get_db();
    $stmt = $db->prepare('SELECT value FROM settings WHERE key = :k LIMIT 1');
    $stmt->execute([':k' => $key]);
    $row = $stmt->fetch();
    return $row ? (string)$row['value'] : $fallback;
}

function set_setting(string $key, string $value): void {
    $db = get_db();
    $stmt = $db->prepare('
        INSERT INTO settings (key, value) VALUES (:k, :v)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
    ');
    $stmt->execute([':k' => $key, ':v' => $value]);
}

function get_active_portrait(): array {
    $db = get_db();
    $row = $db->query('SELECT * FROM portraits WHERE is_active = 1 ORDER BY id DESC LIMIT 1')->fetch();
    $caption = get_setting('caption', DEFAULT_CAPTION);

    if ($row && is_file(UPLOAD_DIR . '/' . basename($row['filename']))) {
        $fn = basename($row['filename']);
        return [
            'has_photo' => true,
            'id' => (int)$row['id'],
            'filename' => $fn,
            'url' => './uploads/' . rawurlencode($fn) . '?v=' . filemtime(UPLOAD_DIR . '/' . $fn),
            'original_name' => (string)$row['original_name'],
            'caption' => $caption,
            'created_at' => (string)$row['created_at'],
        ];
    }

    return [
        'has_photo' => false,
        'id' => null,
        'filename' => null,
        'url' => null,
        'original_name' => null,
        'caption' => $caption,
        'created_at' => null,
    ];
}

function start_admin_session(): void {
    if (session_status() !== PHP_SESSION_ACTIVE) {
        session_set_cookie_params([
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        session_start();
    }
}

function csrf_token(): string {
    start_admin_session();
    if (empty($_SESSION['csrf_token'])) {
        $_SESSION['csrf_token'] = bin2hex(random_bytes(24));
    }
    return $_SESSION['csrf_token'];
}

function verify_csrf(?string $token): bool {
    start_admin_session();
    return is_string($token) && !empty($_SESSION['csrf_token']) && hash_equals($_SESSION['csrf_token'], $token);
}

function is_admin_logged_in(): bool {
    start_admin_session();
    return !empty($_SESSION['admin_auth']) && $_SESSION['admin_auth'] === true;
}

function h(string $str): string {
    return htmlspecialchars($str, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
