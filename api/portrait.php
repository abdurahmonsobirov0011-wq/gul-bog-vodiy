<?php
declare(strict_types=1);

require_once __DIR__ . '/../includes/db.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

try {
    echo json_encode(get_active_portrait(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode([
        'has_photo' => false,
        'error' => 'Database error',
        'caption' => DEFAULT_CAPTION,
    ], JSON_UNESCAPED_UNICODE);
}
