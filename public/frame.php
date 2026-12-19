<?php

declare(strict_types=1);

use MailSimply\Http;
use MailSimply\Mailbox;
use MailSimply\Session;
use MailSimply\UserError;

/*
 * A message body, as a document of its own for the reader's frame.
 *
 * The interface loads this in <iframe sandbox="allow-same-origin
 * allow-popups allow-popups-to-escape-sandbox">: no script runs in it, and
 * links open in a new tab. The policy below is the second wall behind the
 * sanitizer: no scripts, no forms, no frames, and images only from here or
 * inline -- or from anywhere, once the reader has allowed remote content
 * (remote=1: for this message, or for every message from a trusted sender).
 * The policy sandboxes the document the way the frame does, so it runs
 * nothing even when it is opened in a tab of its own.
 */

$config = require dirname(__DIR__).'/bootstrap.php';

$session = new Session($config);
$grant = $session->grant();
$lang = Http::lang($config, $grant['address'] ?? null);
$session->release();

$remote = ($_GET['remote'] ?? '') === '1';
$images = $remote ? "'self' data: https: http:" : "'self' data:";

header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: SAMEORIGIN');
header('Referrer-Policy: no-referrer');
header('Cache-Control: private, no-store');
header("Content-Security-Policy: sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src {$images}; style-src 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'");

if ($grant === null) {
    Http::textError(new UserError('Your session has ended. Sign in again.', 401), $lang);
}

$folder = (string) ($_GET['folder'] ?? '');
$uid = (int) ($_GET['uid'] ?? 0);
$mailbox = null;

try {
    $mailbox = Mailbox::open($config, $grant);

    $partUrl = static fn (string $section): string => 'attachment.php?'.http_build_query(['folder' => $folder, 'uid' => $uid, 'part' => $section, 'inline' => 1]);
    $body = $mailbox->body($folder, $uid, $remote, $partUrl, ($_GET['plain'] ?? '') !== '1');
} catch (Throwable $e) {
    Http::textError(Mailbox::explain($e) ?? $e, $lang);
} finally {
    $mailbox?->close();
}

header('Content-Type: text/html; charset=utf-8');
?><!doctype html>
<html lang="<?= htmlspecialchars($lang->code, ENT_QUOTES) ?>" data-body="<?= $body['plain'] ? 'plain' : 'html' ?>"<?= Http::theme() === null ? '' : ' data-theme="'.Http::theme().'"' ?>>
<head>
<meta charset="utf-8">
<meta name="mail-simply-blocked" content="<?= (int) $body['blocked'] ?>">
<meta name="color-scheme" content="light">
<style>
    @font-face { font-family: "Inter"; font-weight: 400; src: url("assets/fonts/inter-v20-latin_latin-ext-400.woff2") format("woff2"); }
    @font-face { font-family: "Inter"; font-weight: 600; src: url("assets/fonts/inter-v20-latin_latin-ext-600.woff2") format("woff2"); }
    html { color: #1d1f33; }
    html[data-body="html"] { background: #fff; }
    body { display: flow-root; margin: 0; font: 16px/1.6 "Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow-wrap: anywhere; }
    img { max-width: 100%; height: auto; }
    table { max-width: 100%; }
    pre { white-space: pre-wrap; }
    blockquote { margin: 0 0 0 2px; padding-left: 16px; border-left: 2px solid #d5d8e0; color: #64667a; }
    .plain { white-space: pre-wrap; }
    .plain blockquote { margin: 0; }
    .empty { color: #64667a; }
    hr.part { border: 0; border-top: 1px solid #e2e4eb; margin: 24px 0; }
    a { color: #1f9a03; text-underline-offset: 2px; }
    /* Selected text is marked as in the rest of the client. */
    ::selection { background: #b7ed03; color: #020313; }
    /* Plain text follows the theme; HTML mail is written for a white page. */
    html[data-theme="dark"][data-body="plain"] { color-scheme: dark; color: #c3c5d4; }
    html[data-theme="dark"][data-body="plain"] a { color: #55d42f; }
    html[data-theme="dark"][data-body="plain"] blockquote { border-color: #2b2e49; color: #9193a8; }
    html[data-theme="dark"][data-body="plain"] hr.part { border-color: #22243a; }
</style>
</head>
<body><?= $body['html'] === '' ? '<p class="empty">'.htmlspecialchars($lang->get('This message has no text.'), ENT_QUOTES).'</p>' : $body['html'] ?></body>
</html>
