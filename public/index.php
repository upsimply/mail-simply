<?php

declare(strict_types=1);

use MailSimply\Http;
use MailSimply\Lang;
use MailSimply\MailSimply;
use MailSimply\Session;

$config = require dirname(__DIR__).'/bootstrap.php';

mail_simply_headers();
header('Content-Type: text/html; charset=utf-8');

$session = new Session($config);
$grant = $session->grant();
$lang = Http::lang($config, $grant['address'] ?? null);
$t = static fn (string $text, array $replace = []): string => htmlspecialchars($lang->get($text, $replace), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$e = static fn (?string $value): string => htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$title = $config->string('title');
$asset = static fn (string $path): string => $path.'?v='.rawurlencode(MailSimply::VERSION);
// The logo is written into the page, so its letters can follow the theme.
$logo = static fn (): string => (string) file_get_contents(__DIR__.'/assets/logo.svg');
$icon = static fn (string $name, string $class = ''): string => '<svg class="'.rtrim('icon '.$class).'" aria-hidden="true"><use href="'.$e($asset('assets/icons.svg')).'#'.$name.'"/></svg>';
// Light or dark, worked by preferences.js.
$themeSwitch = static fn (): string => '<div class="switch" role="group" aria-label="'.$t('Theme').'">'
    .'<button type="button" data-theme-choice="light" title="'.$t('Light').'" aria-label="'.$t('Light').'">'.$icon('light-mode').'</button>'
    .'<button type="button" data-theme-choice="dark" title="'.$t('Dark').'" aria-label="'.$t('Dark').'">'.$icon('dark-mode').'</button>'
    .'</div>';
// Read while the app loads: one for who has a keyboard, one for who has a finger.
$key = static fn (string $name): string => '<kbd>'.$name.'</kbd>';
$keyTips = [
    strtr($t('Press :key to write a new message.'), [':key' => $key('C')]),
    strtr($t('Press :key to search your mail.'), [':key' => $key('/')]),
    strtr($t('Press :next and :previous to move between messages.'), [':next' => $key('J'), ':previous' => $key('K')]),
    strtr($t('Press :key to reply to the open message.'), [':key' => $key('R')]),
    strtr($t('Press :key to star the open message.'), [':key' => $key('S')]),
    $t('Drag a message onto a folder to move it there.'),
];
$touchTips = [
    $t('Star a message to find it again under :starred, whatever folder it is in.', ['starred' => $lang->get('Starred')]),
    $t('Add a signature under :settings and it goes into the messages you write.', ['settings' => $lang->get('Settings')]),
];
$panelUrl = $config->string('panel_url');
$supportUrl = $config->string('support_url');

$theme = Http::theme();
$login = null;

if ($grant === null) {
    // The sign-in page is the same in either theme, as the control panel's is.
    $theme = 'light';

    // A language picked on this page is kept, and the address bar is left clean.
    if (is_string($_GET['lang'] ?? null) && Lang::isAvailable($_GET['lang'])) {
        setcookie('lang', $_GET['lang'], ['expires' => time() + 31536000, 'path' => '/', 'secure' => $config->bool('session.secure'), 'samesite' => 'Lax']);
        header('Location: ./'.(is_string($_GET['user'] ?? null) ? '?user='.rawurlencode(mb_substr($_GET['user'], 0, 254)) : ''));
        exit;
    }

    $login = $_SESSION['login'] ?? ['error' => null, 'address' => null];
    unset($_SESSION['login']);
    $_SESSION['login_csrf'] ??= bin2hex(random_bytes(32));
    $prefill = is_string($_GET['user'] ?? null) ? mb_substr($_GET['user'], 0, 254) : ($login['address'] ?? '');
}
?><!doctype html>
<html lang="<?= $e($lang->code) ?>"<?= $theme === null ? '' : ' data-theme="'.$theme.'"' ?><?= $grant === null ? '' : ' class="is-loading"' ?>>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex, nofollow">
    <title><?= $grant === null ? $t('Sign In') : $e($grant['address']) ?> - <?= $e($title) ?></title>
    <meta name="application-name" content="<?= $e($title) ?>">
    <link rel="icon" href="<?= $e($asset('assets/favicon.svg')) ?>" type="image/svg+xml">
    <script src="<?= $e($asset('assets/preferences.js')) ?>"></script>
    <link rel="stylesheet" href="<?= $e($asset('assets/app.css')) ?>">
<?php if ($grant !== null) { ?>
<?php foreach (['inter-v20-latin_latin-ext-400', 'inter-v20-latin_latin-ext-500', 'inter-v20-latin_latin-ext-600', 'Matter-TRIAL-Regular'] as $font) { ?>
<?php if (is_file(__DIR__.'/assets/fonts/'.$font.'.woff2')) { ?>
    <link rel="preload" href="assets/fonts/<?= $font ?>.woff2" as="font" type="font/woff2" crossorigin>
<?php } ?>
<?php } ?>
    <meta name="csrf-token" content="<?= $e($session->csrf()) ?>">
    <script type="application/json" id="mail-simply-lang"><?= json_encode(['code' => $lang->code, 'lines' => $lang->all(), 'languages' => Lang::AVAILABLE], JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_UNICODE) ?></script>
    <script src="<?= $e($asset('assets/app.js')) ?>" defer></script>
    <script src="<?= $e($asset('assets/vendor/alpine.min.js')) ?>" defer></script>
<?php } ?>
</head>
<body>
<?php if ($grant === null) { ?>
    <main class="signed-out">
        <div class="backdrop" aria-hidden="true">
            <div class="backdrop-pattern">
<?php for ($copy = 0; $copy < 4; $copy++) { ?>
                <img src="<?= $e($asset('assets/backdrop.webp')) ?>" alt="" width="3989" height="2376" decoding="async">
<?php } ?>
            </div>
        </div>
        <header>
            <div class="logo"><?= $logo() ?></div>
            <nav class="locale-switch" aria-label="<?= $t('Language') ?>">
<?php foreach (Lang::AVAILABLE as $code => $name) { ?>
                <a href="?lang=<?= $code ?>" data-language lang="<?= $code ?>" aria-label="<?= $e($name) ?>"<?= $code === $lang->code ? ' aria-current="true"' : '' ?>><?= $code ?></a>
<?php } ?>
            </nav>
        </header>
        <div class="signed-out-card">
            <h1><?= $t('Sign In to Your Mailbox') ?></h1>
<?php if ($config->bool('login.enabled')) { ?>
            <form method="post" action="login.php" class="login">
                <input type="hidden" name="csrf" value="<?= $e($_SESSION['login_csrf']) ?>">
<?php if (($login['error'] ?? null) !== null) { ?>
                <p class="alert" role="alert"><?= $t($login['error']) ?></p>
<?php } ?>
                <label class="form-row">
                    <span class="form-label"><?= $t('Email Address') ?></span>
                    <input type="text" name="address" class="form-control" value="<?= $e($prefill) ?>" autocomplete="username" autocapitalize="off" spellcheck="false" required <?= $prefill === '' ? 'autofocus' : '' ?>>
                </label>
                <label class="form-row">
                    <span class="form-label"><?= $t('Password') ?></span>
                    <input type="password" name="password" class="form-control" autocomplete="current-password" required <?= $prefill !== '' ? 'autofocus' : '' ?>>
                </label>
                <button type="submit" class="btn btn--primary btn--wide"><?= $t('Sign In') ?></button>
            </form>
<?php } else { ?>
            <p><?= $t('You are not signed in, or your session has ended.') ?></p>
            <p class="muted"><?= $t('Open webmail again from your control panel to start a new session.') ?></p>
<?php } ?>
        </div>
        <footer>
<?php if ($panelUrl !== '') { ?>
            <a href="<?= $e($panelUrl) ?>" rel="noopener"><?= $t('Go to the Control Panel') ?></a>
<?php } ?>
            <p>&copy; <?= date('Y') ?> upsimply. <?= $t('All rights reserved.') ?></p>
        </footer>
    </main>
<?php } else { ?>
<div class="app-loading">
    <div class="app-loading-main">
        <div class="logo"><?= $logo() ?></div>
        <div class="app-loading-bar" aria-hidden="true"><span></span></div>
        <div class="app-loading-state">
            <div>
                <p class="app-loading-step" role="status"><?= $t('Connecting to your mailbox') ?></p>
                <p class="app-loading-address"><?= $e($grant['address']) ?></p>
            </div>
            <span class="app-loading-percent" aria-hidden="true"></span>
        </div>
    </div>
    <p class="app-loading-tip app-loading-tip--keys"><?= $keyTips[array_rand($keyTips)] ?></p>
    <p class="app-loading-tip app-loading-tip--touch"><?= $touchTips[array_rand($touchTips)] ?></p>
    <p class="app-loading-slow"><?= $t('This is taking longer than usual.') ?> <a href="./"><?= $t('Try Again') ?></a></p>
</div>
<div class="app" x-data="mailSimply" x-cloak @keydown.window="shortcut($event)" :class="{ 'show-reader': view === 'reader', 'show-folders': foldersOpen }">
    <div class="brand">
        <button type="button" class="icon-button menu-toggle" @click="foldersOpen = !foldersOpen" :aria-label="t('Folders')"><?= $icon('menu') ?></button>
        <div class="logo"><?= $logo() ?></div>
    </div>

    <header class="topbar">
        <form class="search" role="search" @submit.prevent="search()">
            <input type="search" class="form-control" x-ref="search" x-model="query" :placeholder="t('Search mail')" :aria-label="t('Search mail')" autocomplete="off" spellcheck="false">
            <label class="search-body" :title="t('Also search the message text. Slower in large folders.')">
                <input type="checkbox" class="form-check" x-model="searchBody" @change="query && search()">
                <span x-text="t('Text')"></span>
            </label>
        </form>
        <div class="account menu" x-data="{ open: false }" @click.outside="open = false" @keydown.escape="open && $event.stopPropagation(); open = false">
            <button type="button" class="account-button" @click="open = !open" :aria-expanded="open">
                <span x-text="address"></span>
                <?= $icon('down') ?>
            </button>
            <div class="menu-items menu-items--right" x-show="open" x-transition.opacity.duration.150ms @click="$event.target.closest('.menu-switches') || (open = false)">
                <div class="menu-heading">
                    <strong x-text="settings.name || address"></strong>
                    <span class="muted small" x-show="settings.name" x-text="address"></span>
                </div>
                <button type="button" class="menu-item" @click="openSettings()" x-text="t('Settings')"></button>
                <button type="button" class="menu-item" @click="openProblems()" x-text="t('Recent Problems')"></button>
<?php if ($supportUrl !== '') { ?>
                <a class="menu-item" href="<?= $e($supportUrl) ?>" target="_blank" rel="noopener" x-text="t('Help')"></a>
<?php } ?>
<?php if ($panelUrl !== '') { ?>
                <a class="menu-item" href="<?= $e($panelUrl) ?>" rel="noopener" x-text="t('Control Panel')"></a>
<?php } ?>
                <div class="menu-group menu-switches">
                    <span x-text="t('Language')"></span>
                    <div class="switch" role="group" :aria-label="t('Language')">
<?php foreach (Lang::AVAILABLE as $code => $name) { ?>
                        <button type="button" lang="<?= $code ?>" title="<?= $e($name) ?>" aria-label="<?= $e($name) ?>" aria-pressed="<?= $code === $lang->code ? 'true' : 'false' ?>" @click="switchLanguage('<?= $code ?>')"><?= strtoupper($code) ?></button>
<?php } ?>
                    </div>
                    <span x-text="t('Theme')"></span>
                    <?= $themeSwitch() ?>

                </div>
                <div class="menu-group">
                    <form method="post" action="logout.php">
                        <input type="hidden" name="csrf" :value="csrf">
                        <button type="submit" class="menu-item" x-text="t('Sign Out')"></button>
                    </form>
                </div>
            </div>
        </div>
    </header>

    <aside class="sidebar" @click.self="foldersOpen = false">
        <nav class="folders-panel">
            <button type="button" class="btn btn--primary" @click="foldersOpen = false; compose()" x-text="t('New Message')"></button>

            <ul class="folders" :aria-label="t('Folders')">
                <template x-for="item in visibleFolders()" :key="item.id">
                    <li class="folder-row" :class="{ active: folder === item.id, parent: hasChildren(item), 'drop-target': dropTarget === item.id }" :style="`--depth: ${item.depth}`"
                        @dragover.prevent="item.selectable && (dropTarget = item.id)"
                        @dragleave="dropTarget = null"
                        @drop.prevent="dropOn(item, $event)">
                        <button type="button" class="folder" @click="openFolder(item.id)" :disabled="!item.selectable" :title="item.path" :aria-current="folder === item.id">
                            <span class="folder-name" x-text="folderName(item)"></span>
                            <span class="count" :class="{ 'count--inbox': item.role === 'inbox' }" x-show="item.unread > 0 && item.role !== 'sent' && item.role !== 'trash' && item.role !== 'drafts'" x-text="item.unread"></span>
                            <span class="count" x-show="item.role === 'drafts' && item.total > 0" x-text="item.total"></span>
                        </button>
                        <button type="button" class="twisty" :class="{ 'is-collapsed': collapsed[item.id] }" x-show="hasChildren(item)" @click="toggleCollapsed(item.id)" :aria-label="folderName(item)" :aria-expanded="!collapsed[item.id]"><?= $icon('down') ?></button>
                    </li>
                </template>
            </ul>

            <div class="folder-tools">
                <button type="button" class="btn btn--outline btn--sm" @click="openFolderDialog('create')" x-text="t('New Folder')"></button>
                <button type="button" class="btn btn--outline btn--sm" x-show="currentFolder() && !currentFolder().role" @click="openFolderDialog('rename')" x-text="t('Rename Folder')"></button>
                <button type="button" class="btn btn--outline btn--danger btn--sm" x-show="currentFolder() && !currentFolder().role" @click="deleteFolder()" x-text="t('Delete Folder')"></button>
            </div>

            <div class="quota" x-show="quota && quota.limit > 0">
                <span class="quota-bar" :class="{ warn: quotaRatio() > 0.85 }"><span :style="`width: ${Math.min(100, quotaRatio() * 100)}%`"></span></span>
                <span x-text="t(':used of :limit used', { used: bytes(quota?.used || 0), limit: bytes(quota?.limit || 0) })"></span>
            </div>
        </nav>
    </aside>

    <main class="window">
        <section class="list-pane" :class="{ 'is-empty': !messages.length }" :aria-busy="listLoading ? 'true' : 'false'">
            <div class="list-head">
                <div class="list-title">
                    <h2 x-text="currentFolder() ? folderName(currentFolder()) : ''"></h2>
                    <span class="list-status muted small" x-text="listStatus()"></span>
                    <button type="button" class="icon-button" @click="reloadList(false)" :title="t('Refresh')" :aria-label="t('Refresh')" :class="{ spinning: listLoading }"><?= $icon('refresh') ?></button>
                </div>
                <div class="list-tools">
                    <input type="checkbox" class="form-check" x-show="messages.length || placeholderRows()" :checked="allSelected()" x-effect="$el.indeterminate = someSelected()" @change="toggleAll($event.target.checked)" :title="t('Select All')" :aria-label="t('Select All')">
                    <template x-if="!selected.length">
                        <button type="button" class="chip" :class="{ on: filterUnread }" :aria-pressed="filterUnread" @click="filterUnread = !filterUnread; reloadList(true)" x-text="t('Unread')"></button>
                    </template>
                    <template x-if="!selected.length && !isStarredList()">
                        <button type="button" class="chip" :class="{ on: filterFlagged }" :aria-pressed="filterFlagged" @click="filterFlagged = !filterFlagged; reloadList(true)" x-text="t('Starred')"></button>
                    </template>
                    <template x-if="selected.length">
                        <span class="list-tools__count" x-text="t(':count selected', { count: selected.length })"></span>
                    </template>
                    <span class="spacer"></span>
                    <button type="button" class="link" x-show="!selected.length && messages.length && currentFolder() && currentFolder().unread > 0" @click="markAllRead()" x-text="t('Mark All Read')"></button>
                    <button type="button" class="link link--danger" x-show="!selected.length && isTrashLike() && messages.length" @click="emptyFolder()" x-text="currentFolder()?.role === 'junk' ? t('Empty Junk') : t('Empty Trash')"></button>
                    <button type="button" class="icon-button" x-show="selected.length" @click="flagSelected('seen', true)" :title="t('Mark Read')" :aria-label="t('Mark Read')"><?= $icon('read') ?></button>
                    <button type="button" class="icon-button" x-show="selected.length" @click="flagSelected('seen', false)" :title="t('Mark Unread')" :aria-label="t('Mark Unread')"><?= $icon('unread') ?></button>
                    <button type="button" class="icon-button" :class="{ 'is-on': selectedAllFlagged() }" x-show="selected.length" @click="flagSelected('flagged', !selectedAllFlagged())" :title="selectedAllFlagged() ? t('Remove Star') : t('Add Star')" :aria-label="selectedAllFlagged() ? t('Remove Star') : t('Add Star')"><?= $icon('star', 'icon--off').$icon('star-on', 'icon--on') ?></button>
                    <div class="menu" x-show="selected.length" x-data="{ open: false }" @click.outside="open = false" @keydown.escape="open && $event.stopPropagation(); open = false">
                        <button type="button" class="icon-button" @click="open = !open" :title="t('Move To')" :aria-label="t('Move To')" :aria-expanded="open"><?= $icon('move') ?></button>
                        <div class="menu-items menu-items--right" x-show="open" @click="open = false">
                            <template x-for="target in moveTargets()" :key="target.id">
                                <button type="button" class="menu-item" :style="`padding-left: ${12 + target.depth * 14}px`" @click="moveSelected(target.id)" x-text="folderName(target)"></button>
                            </template>
                        </div>
                    </div>
                    <button type="button" class="icon-button icon-button--danger" x-show="selected.length" @click="deleteSelected()" :title="isTrashLike() ? t('Delete Forever') : t('Delete')" :aria-label="isTrashLike() ? t('Delete Forever') : t('Delete')"><?= $icon('trash') ?></button>
                </div>
            </div>

            <ul class="messages" :class="{ selecting: selected.length }" :aria-label="t('Messages')">
                <template x-for="row in messages" :key="row.key">
                    <li class="message" :class="{ unread: !row.flags.seen, active: opened === row.key, selected: selected.includes(row.key) }"
                        draggable="true" @dragstart="dragStart($event, row)">
                        <button type="button" class="message-row" @click="openMessage(row)">
                            <span class="row-top">
                                <span class="correspondent" x-text="correspondent(row)"></span>
                                <span class="row-icons">
                                    <span x-show="row.attachments" :title="t('Has Attachments')"><?= $icon('paperclip') ?></span>
                                    <span x-show="row.flags.answered" :title="t('Answered')"><?= $icon('reply') ?></span>
                                    <span x-show="row.flags.forwarded" :title="t('Forwarded')"><?= $icon('forward') ?></span>
                                </span>
                                <time class="date" :datetime="row.date" x-text="shortDate(row.date)" :title="longDate(row.date)"></time>
                            </span>
                            <span class="subject" x-text="row.subject || t('(no subject)')"></span>
                            <span class="preview" x-show="row.preview" x-text="row.preview"></span>
                        </button>
                        <label class="check">
                            <input type="checkbox" class="form-check" :checked="selected.includes(row.key)" @change="toggleSelect(row.key, $event)" :aria-label="t('Select')">
                        </label>
                        <button type="button" class="star" :class="{ 'is-on': row.flags.flagged }" @click="toggleFlag(row)" :aria-label="row.flags.flagged ? t('Remove Star') : t('Add Star')" :aria-pressed="row.flags.flagged"><?= $icon('star', 'icon--off').$icon('star-on', 'icon--on') ?></button>
                    </li>
                </template>
            </ul>

            <!-- The shape of the messages to come, while there are none to show. -->
            <div class="list-placeholder" aria-hidden="true">
                <template x-for="row in placeholderRows()" :key="row">
                    <div class="message-row"><i class="bar"></i><i class="bar"></i><i class="bar"></i></div>
                </template>
            </div>

            <div class="list-footer">
                <p class="empty" x-show="folder && !listLoading && !messages.length && !listError" x-text="activeQuery || filterUnread || filterFlagged ? t('No messages match.') : (isStarredList() ? t('No starred messages yet.') : t('This folder is empty.'))"></p>
                <p class="empty empty--error" x-show="listError" x-text="listError"></p>
                <div class="pager" x-show="pages > 1">
                    <button type="button" class="btn btn--outline btn--sm" @click="goToPage(page - 1)" :disabled="page <= 1 || listLoading" x-text="t('Newer')"></button>
                    <span class="small muted" x-text="t('Page :page of :pages', { page, pages })"></span>
                    <button type="button" class="btn btn--outline btn--sm" @click="goToPage(page + 1)" :disabled="page >= pages || listLoading" x-text="t('Older')"></button>
                </div>
            </div>

            <button type="button" class="btn btn--primary compose-float" x-show="!composer" @click="compose()" x-text="t('New Message')"></button>
        </section>

        <section class="reader-pane" aria-live="polite">
            <template x-if="!message && !messageLoading">
                <div class="reader-empty" x-show="messages.length || placeholderRows()">
                    <div class="slate">
                        <div class="slate-art" aria-hidden="true">
                            <div class="slate-row"><i></i><span></span></div>
                            <div class="slate-row"><i></i><span></span></div>
                            <div class="slate-row slate-row--front"><i></i><div><span></span><span></span></div></div>
                        </div>
                        <h2 x-text="t('No Message Selected')"></h2>
                        <p x-text="t('Pick a message from the list to read it here.')"></p>
                    </div>
                </div>
            </template>
            <!-- Opened by its address, from a page of the list that is not the one shown. -->
            <template x-if="!message && messageLoading">
                <div class="reader" aria-hidden="true">
                    <div class="reader-toolbar"></div>
                    <div class="reader-body">
                        <div class="head-placeholder"><i class="bar"></i><i class="bar"></i><i class="bar"></i></div>
                        <div class="body-placeholder"><?= str_repeat('<i class="bar"></i>', 5) ?></div>
                    </div>
                </div>
            </template>
            <template x-if="message">
                <article class="reader">
                    <div class="reader-toolbar">
                        <button type="button" class="icon-button back" @click="closeMessage()" :aria-label="t('Back')"><?= $icon('back') ?></button>
                        <template x-if="isDraft(message)">
                            <button type="button" class="btn btn--primary btn--sm" @click="compose('draft', message)" x-text="t('Edit Draft')"></button>
                        </template>
                        <button type="button" class="icon-button" @click="toggleFlag(message)" :class="{ 'is-on': message.flags.flagged }" :title="message.flags.flagged ? t('Remove Star') : t('Add Star')" :aria-label="message.flags.flagged ? t('Remove Star') : t('Add Star')" :aria-pressed="message.flags.flagged"><?= $icon('star', 'icon--off').$icon('star-on', 'icon--on') ?></button>
                        <button type="button" class="icon-button" x-show="currentFolder()?.role !== 'junk'" @click="moveMessage('junk')" :title="t('Move to Junk')" :aria-label="t('Move to Junk')"><?= $icon('junk') ?></button>
                        <button type="button" class="icon-button icon-button--danger" @click="deleteMessage()" :title="t('Delete') + ' (Del)'" :aria-label="t('Delete')"><?= $icon('trash') ?></button>
                        <div class="menu" x-data="{ open: false }" @click.outside="open = false" @keydown.escape="open && $event.stopPropagation(); open = false">
                            <button type="button" class="icon-button" @click="open = !open" :aria-label="t('More')" :aria-expanded="open"><?= $icon('more') ?></button>
                            <div class="menu-items" x-show="open" x-transition.opacity.duration.150ms @click="open = false">
                                <button type="button" class="menu-item" @click="markUnread()" x-text="t('Mark Unread')"></button>
                                <button type="button" class="menu-item" @click="togglePlain()" x-text="plainView ? t('Show Formatted') : t('Show Plain Text')"></button>
                                <a class="menu-item" :href="attachmentUrl('raw')" x-text="t('Download Message (.eml)')"></a>
                                <div class="menu-group">
                                    <template x-for="target in moveTargets(message.folder)" :key="target.id">
                                        <button type="button" class="menu-item" @click="moveMessage(null, target.id)" x-text="t('Move to :folder', { folder: folderName(target) })"></button>
                                    </template>
                                </div>
                            </div>
                        </div>
                        <div class="reader-pages" x-show="openedPosition()">
                            <span x-text="t(':position of :total', { position: openedPosition(), total: Math.max(total, openedPosition()) })"></span>
                            <button type="button" class="icon-button" @click="stepMessage(-1)" :disabled="!canStep(-1)" :title="t('Previous Message') + ' (k)'" :aria-label="t('Previous Message')"><?= $icon('down', 'icon--left') ?></button>
                            <button type="button" class="icon-button" @click="stepMessage(1)" :disabled="!canStep(1)" :title="t('Next Message') + ' (j)'" :aria-label="t('Next Message')"><?= $icon('down', 'icon--right') ?></button>
                        </div>
                    </div>

                    <div class="reader-body">
                        <header class="reader-head">
                            <h1 x-text="message.subject || t('(no subject)')"></h1>
                            <div class="sender">
                                <strong x-text="message.from[0]?.name || message.from[0]?.email || t('Unknown sender')"></strong>
                                <button type="button" class="link" x-show="message.from[0]?.name" @click="composeTo(message.from[0])" x-text="message.from[0]?.email || ''"></button>
                                <time :datetime="message.date" x-text="longDate(message.date)"></time>
                            </div>
                            <div class="recipients">
                                <template x-for="row in recipientRows()" :key="row.label">
                                    <div><span x-text="row.label"></span> <span x-text="row.value"></span></div>
                                </template>
                            </div>
                            <p class="unsubscribe" x-show="message.unsubscribe">
                                <a class="link" :href="message.unsubscribe" target="_blank" rel="noopener noreferrer" x-text="t('Unsubscribe')"></a>
                            </p>
                        </header>

                        <!-- Lies where the body will be, and takes no room of its own. -->
                        <div class="body-placeholder" :class="{ 'is-over': bodyShown() }" aria-hidden="true"><?= str_repeat('<i class="bar"></i>', 5) ?></div>

                        <!-- All of this comes into view at once, when the body has been loaded and measured. -->
                        <div class="reader-content" :class="{ 'is-loading': !bodyShown() }" :aria-busy="bodyShown() ? 'false' : 'true'">
                            <div class="notice" x-show="blocked > 0 && !remoteAllowed">
                                <span x-text="t('Images from the web were blocked to protect your privacy.')"></span>
                                <button type="button" class="link" @click="allowRemote()" x-text="t('Show Images')"></button>
                                <button type="button" class="link" x-show="message.from[0]?.email" @click="trustSender()" x-text="t('Always Show from This Sender')"></button>
                            </div>

                            <div class="attachments" x-show="message.attachments.length">
                                <template x-for="file in message.attachments" :key="file.part">
                                    <a class="attachment" :href="attachmentUrl(file.part)" :title="file.name">
                                        <template x-if="file.image">
                                            <img :src="attachmentUrl(file.part, true)" alt="" loading="lazy">
                                        </template>
                                        <template x-if="!file.image">
                                            <span class="file-type" x-text="extension(file.name)"></span>
                                        </template>
                                        <span class="file-name" x-text="file.name"></span>
                                        <span class="file-size" x-text="bytes(file.size)"></span>
                                    </a>
                                </template>
                            </div>

                            <div class="body-frame" :class="{ 'is-html': frameHtml }">
                                <iframe x-ref="frame" :src="frameUrl()" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" :title="t('Message')" @load="frameLoaded($event.target)"></iframe>
                            </div>

                            <template x-if="!isDraft(message)">
                                <div class="reader-actions">
                                    <button type="button" class="btn btn--outline btn--sm" @click="compose('reply', message)" :title="t('Reply') + ' (r)'" x-text="t('Reply')"></button>
                                    <button type="button" class="btn btn--outline btn--sm" @click="compose('replyAll', message)" :title="t('Reply All') + ' (a)'" x-text="t('Reply All')"></button>
                                    <button type="button" class="btn btn--outline btn--sm" @click="compose('forward', message)" :title="t('Forward') + ' (f)'" x-text="t('Forward')"></button>
                                </div>
                            </template>
                        </div>
                    </div>
                </article>
            </template>
        </section>
    </main>

    <!-- Compose -->
    <template x-if="composer">
        <section class="modal composer" role="dialog" tabindex="-1" :aria-label="t('New Message')" @keydown.escape.stop="closeComposer()"
                 @dragover="dragFiles($event)" @dragleave.self="composer.dragging = false" @drop="dropFiles($event)">
            <header>
                <h2 x-text="composer.subject || t('New Message')"></h2>
                <span class="composer-status small muted" x-text="composer.status"></span>
                <button type="button" class="btn btn--outline btn--sm btn--icon" @click="closeComposer()" :title="t('Close')" :aria-label="t('Close')"><?= $icon('close') ?></button>
            </header>

            <div class="composer-fields">
                <div class="field">
                    <span class="field-label" x-text="t('From')"></span>
                    <span class="field-value" x-text="(settings.name ? settings.name + ' <' + address + '>' : address)"></span>
                </div>
                <template x-for="kind in ['to', 'cc', 'bcc']" :key="kind">
                    <div class="field" x-show="kind === 'to' || composer.show[kind]">
                        <label class="field-label" :for="'field-' + kind" x-text="t(kind === 'to' ? 'To' : (kind === 'cc' ? 'Cc' : 'Bcc'))"></label>
                        <div class="recipients-input" @click="document.getElementById('field-' + kind)?.focus()">
                            <template x-for="(entry, index) in composer[kind]" :key="kind + index + entry.email">
                                <span class="recipient" :class="{ invalid: !validEmail(entry.email) }" :title="entry.email">
                                    <span x-text="entry.name || entry.email"></span>
                                    <button type="button" class="remove" @click.stop="removeRecipient(kind, index)" :aria-label="t('Remove')"><?= $icon('close') ?></button>
                                </span>
                            </template>
                            <input type="text" :id="'field-' + kind" x-model="composer.typing[kind]"
                                   @input="suggest(kind)" @keydown="recipientKey($event, kind)" @blur="setTimeout(() => commitRecipient(kind), 150)"
                                   @paste="setTimeout(() => commitRecipient(kind), 0)"
                                   autocomplete="off" spellcheck="false" :aria-label="t(kind === 'to' ? 'To' : (kind === 'cc' ? 'Cc' : 'Bcc'))">
                        </div>
                        <template x-if="kind === 'to'">
                            <div class="field-extra">
                                <button type="button" class="link" x-show="!composer.show.cc" @click="composer.show.cc = true" x-text="t('Cc')"></button>
                                <button type="button" class="link" x-show="!composer.show.bcc" @click="composer.show.bcc = true" x-text="t('Bcc')"></button>
                            </div>
                        </template>
                        <ul class="suggestions" x-show="composer.suggestFor === kind && composer.suggestions.length">
                            <template x-for="(item, index) in composer.suggestions" :key="item.email">
                                <li :class="{ active: index === composer.suggestIndex }">
                                    <button type="button" class="menu-item" @mousedown.prevent="pickSuggestion(kind, item)">
                                        <span x-text="item.name || item.email"></span>
                                        <span class="muted small" x-show="item.name" x-text="item.email"></span>
                                    </button>
                                </li>
                            </template>
                        </ul>
                    </div>
                </template>
                <div class="field">
                    <label class="field-label" for="field-subject" x-text="t('Subject')"></label>
                    <input type="text" id="field-subject" class="subject-input" x-model="composer.subject" @input="touch()" maxlength="500">
                </div>
            </div>

            <div class="editor-toolbar">
                <template x-if="composer.html">
                    <div class="editor-tools">
<?php foreach ([
        ['bold', "format('bold')", 'Bold'],
        ['italic', "format('italic')", 'Italic'],
        ['underline', "format('underline')", 'Underline'],
        ['strike', "format('strikeThrough')", 'Strikethrough'],
        null,
        ['bullets', "format('insertUnorderedList')", 'Bulleted List'],
        ['numbers', "format('insertOrderedList')", 'Numbered List'],
        ['quote', "format('formatBlock', 'blockquote')", 'Quote'],
        ['link', 'insertLink()', 'Link'],
        ['clear', "format('removeFormat')", 'Clear Formatting'],
    ] as $tool) { ?>
<?php if ($tool === null) { ?>
                        <span class="sep"></span>
<?php } else { ?>
                        <button type="button" class="icon-button" @mousedown.prevent @click="<?= $tool[1] ?>" title="<?= $t($tool[2]) ?>" aria-label="<?= $t($tool[2]) ?>"><?= $icon($tool[0]) ?></button>
<?php } ?>
<?php } ?>
                    </div>
                </template>
                <span class="spacer"></span>
                <button type="button" class="link" @click="togglePlainCompose()" x-text="composer.html ? t('Plain Text') : t('Rich Text')"></button>
            </div>

            <div class="editor-wrap">
                <div class="editor" x-ref="editor" x-show="composer.html" contenteditable="true" x-init="sealEditor($el)" @input="touch()" @paste="pasteInto($event)" :aria-label="t('Message')" role="textbox" aria-multiline="true"></div>
                <textarea class="editor plain" x-ref="plainEditor" x-show="!composer.html" x-model="composer.text" @input="touch()" :aria-label="t('Message')"></textarea>
            </div>

            <div class="composer-attachments" x-show="composer.attachments.length">
                <template x-for="(file, index) in composer.attachments" :key="file.key">
                    <span class="upload" :class="{ failed: file.error }">
                        <span class="file-name" x-text="file.name"></span>
                        <span class="small" x-text="file.error || (file.progress < 100 ? file.progress + '%' : bytes(file.size))"></span>
                        <button type="button" class="remove" @click="removeAttachment(index)" :aria-label="t('Remove')"><?= $icon('close') ?></button>
                    </span>
                </template>
            </div>

            <footer class="composer-foot">
                <button type="button" class="btn btn--sm btn--primary" @click="send()" :disabled="composer.sending || uploading()" x-text="composer.sending ? t('Sending…') : t('Send')"></button>
                <button type="button" class="btn btn--sm btn--outline" @click="saveDraft(false)" :disabled="composer.saving || composer.sending" x-text="t('Save Draft')"></button>
                <span class="spacer"></span>
                <label class="btn btn--sm btn--ghost attach">
                    <input type="file" multiple @change="addFiles($event.target.files); $event.target.value = ''">
                    <?= $icon('paperclip') ?>
                    <span x-text="t('Attach')"></span>
                </label>
                <button type="button" class="btn btn--sm btn--ghost btn--danger discard" @click="discardComposer()" :disabled="composer.sending"><?= $icon('trash') ?><span x-text="t('Discard')"></span></button>
            </footer>
            <div class="drop-hint" x-show="composer.dragging"><span x-text="t('Drop files to attach them')"></span></div>
        </section>
    </template>

    <!-- Settings -->
    <template x-if="settingsForm">
        <div class="modal-scroll" @pointerdown="pressedOutside = $event.target === $el" @click.self="pressedOutside && (settingsForm = null)" @keydown.escape.window="settingsForm = null">
            <form class="modal" @submit.prevent="saveSettings()" role="dialog" aria-modal="true" tabindex="-1" x-init="$nextTick(() => $el.focus({ preventScroll: true }))" :aria-label="t('Settings')">
                <header>
                    <h2 x-text="t('Settings')"></h2>
                    <button type="button" class="btn btn--outline btn--sm btn--icon" @click="settingsForm = null" :aria-label="t('Close')"><?= $icon('close') ?></button>
                </header>
                <div class="modal-body">
                    <label class="form-row">
                        <span class="form-label" x-text="t('Your Name')"></span>
                        <input type="text" class="form-control" x-model="settingsForm.name" maxlength="120" :placeholder="address">
                        <span class="form-hint" x-text="t('Shown to the people you write to.')"></span>
                    </label>
                    <div class="form-row">
                        <span class="form-label" x-text="t('Signature')"></span>
                        <div class="form-control small-editor" x-ref="signatureEditor" contenteditable="true" role="textbox" aria-multiline="true" :aria-label="t('Signature')" x-init="$el.innerHTML = settingsForm.signature; sealEditor($el)" @paste="pasteHtml($event)" @drop.prevent></div>
                        <span class="form-hint" x-text="t('Added to the messages you write.')"></span>
                    </div>
                    <label class="form-row">
                        <span class="form-label" x-text="t('Write Messages As')"></span>
                        <select class="form-control" x-model="settingsForm.format">
                            <option value="html" x-text="t('Rich Text')"></option>
                            <option value="plain" x-text="t('Plain Text')"></option>
                        </select>
                    </label>
                    <label class="form-row">
                        <span class="form-label" x-text="t('Language')"></span>
                        <select class="form-control" x-model="settingsForm.language">
                            <option value="" x-text="t('Browser Default')"></option>
                            <template x-for="(label, code) in languages" :key="code">
                                <option :value="code" x-text="label" :selected="settingsForm.language === code"></option>
                            </template>
                        </select>
                    </label>
                    <div class="form-row" x-show="settingsForm.trusted.length">
                        <span class="form-label" x-text="t('Images Always Shown From')"></span>
                        <ul class="lines trusted">
                            <template x-for="(entry, index) in settingsForm.trusted" :key="entry">
                                <li><span x-text="entry"></span> <button type="button" class="link link--danger" @click="settingsForm.trusted.splice(index, 1)" x-text="t('Remove')"></button></li>
                            </template>
                        </ul>
                    </div>
                </div>
                <footer>
                    <button type="submit" class="btn btn--primary btn--sm" :disabled="settingsForm.saving" x-text="t('Save')"></button>
                    <button type="button" class="btn btn--outline btn--sm" @click="settingsForm = null" x-text="t('Cancel')"></button>
                    <span class="app-version muted">upsimply mail <?= $e(MailSimply::version()) ?></span>
                </footer>
            </form>
        </div>
    </template>

    <!-- Recent problems -->
    <template x-if="problemsDialog">
        <div class="modal-scroll" @pointerdown="pressedOutside = $event.target === $el" @click.self="pressedOutside && (problemsDialog = null)" @keydown.escape.window="problemsDialog = null">
            <div class="modal" role="dialog" aria-modal="true" tabindex="-1" x-init="$nextTick(() => $el.focus({ preventScroll: true }))" :aria-label="t('Recent Problems')">
                <header>
                    <h2 x-text="t('Recent Problems')"></h2>
                    <button type="button" class="btn btn--outline btn--sm btn--icon" @click="problemsDialog = null" :aria-label="t('Close')"><?= $icon('close') ?></button>
                </header>
                <div class="modal-body">
                    <p x-show="problemsDialog.loading" x-text="t('Loading…')"></p>
                    <p x-show="!problemsDialog.loading && !problemsDialog.items.length" x-text="t('Nothing has gone wrong lately.')"></p>
                    <ul class="lines problems" x-show="problemsDialog.items.length">
                        <template x-for="(item, index) in problemsDialog.items" :key="index + item.time">
                            <li>
                                <div class="problem-head">
                                    <strong x-text="item.subject || t('(no subject)')"></strong>
                                    <span class="muted small" x-text="longDate(item.time)"></span>
                                </div>
                                <div class="muted small" x-show="item.recipients.length" x-text="t('To') + ': ' + item.recipients.join(', ')"></div>
                                <div class="problem-message" x-text="item.message"></div>
                            </li>
                        </template>
                    </ul>
                </div>
                <footer>
                    <button type="button" class="btn btn--primary btn--sm" @click="problemsDialog = null" x-text="t('Close')"></button>
                    <button type="button" class="btn btn--outline btn--danger btn--sm" x-show="problemsDialog.items.length" @click="clearProblems()" :disabled="problemsDialog.clearing" x-text="t('Clear')"></button>
                </footer>
            </div>
        </div>
    </template>

    <!-- Folder dialog -->
    <template x-if="folderDialog">
        <div class="modal-scroll" @pointerdown="pressedOutside = $event.target === $el" @click.self="pressedOutside && (folderDialog = null)" @keydown.escape.window="folderDialog = null">
            <form class="modal" @submit.prevent="submitFolderDialog()" role="dialog" aria-modal="true">
                <header>
                    <h2 x-text="folderDialog.mode === 'create' ? t('New Folder') : t('Rename Folder')"></h2>
                    <button type="button" class="btn btn--outline btn--sm btn--icon" @click="folderDialog = null" :aria-label="t('Close')"><?= $icon('close') ?></button>
                </header>
                <div class="modal-body">
                    <p class="alert" x-show="folderDialog.error" x-text="folderDialog.error"></p>
                    <label class="form-row">
                        <span class="form-label" x-text="t('Name')"></span>
                        <input type="text" class="form-control" x-model="folderDialog.name" maxlength="100" required x-init="$nextTick(() => $el.focus())">
                    </label>
                    <label class="form-row" x-show="folderDialog.mode === 'create'">
                        <span class="form-label" x-text="t('Inside')"></span>
                        <select class="form-control" x-model="folderDialog.parent">
                            <option value="" x-text="t('(top level)')"></option>
                            <template x-for="item in folders.filter(f => f.selectable)" :key="item.id">
                                <option :value="item.id" x-text="'  '.repeat(item.depth) + folderName(item)"></option>
                            </template>
                        </select>
                    </label>
                </div>
                <footer>
                    <button type="submit" class="btn btn--primary btn--sm" :disabled="folderDialog.saving" x-text="folderDialog.mode === 'create' ? t('Create') : t('Rename')"></button>
                    <button type="button" class="btn btn--outline btn--sm" @click="folderDialog = null" x-text="t('Cancel')"></button>
                </footer>
            </form>
        </div>
    </template>

    <!-- A question the app has to ask before it goes on -->
    <dialog class="question" x-ref="question" tabindex="-1" aria-labelledby="question-title" @keydown.stop @keydown.escape.prevent="answer(null)" @cancel.prevent="answer(null)">
        <div class="modal-scroll" @pointerdown="pressedOutside = $event.target === $el" @click.self="pressedOutside && answer(null)">
            <form class="modal" @submit.prevent="answer(question?.field ? question.value : true)">
                <header>
                    <h2 id="question-title" x-text="question?.title"></h2>
                    <button type="button" class="btn btn--outline btn--sm btn--icon" @click="answer(null)" :aria-label="t('Close')"><?= $icon('close') ?></button>
                </header>
                <div class="modal-body">
                    <p x-show="question?.text" x-text="question?.text"></p>
                    <label class="form-row" x-show="question?.field">
                        <span class="form-label" x-text="question?.field"></span>
                        <input type="text" class="form-control" x-ref="questionField" :value="question?.value" @input="question && (question.value = $event.target.value)" autocomplete="off" spellcheck="false">
                    </label>
                </div>
                <footer>
                    <button type="submit" class="btn btn--sm" :class="question?.danger ? 'btn--danger' : 'btn--primary'" x-text="question?.yes"></button>
                    <button type="button" class="btn btn--outline btn--sm" @click="answer(null)" x-text="t('Cancel')"></button>
                </footer>
            </form>
        </div>
    </dialog>

    <div class="toasts" aria-live="assertive">
        <template x-for="toast in toasts" :key="toast.id">
            <div class="toast" :class="toast.kind">
                <span x-text="toast.text"></span>
                <button type="button" class="link" x-show="toast.action" @click="toast.action.run(); dismiss(toast.id)" x-text="toast.action?.label"></button>
                <button type="button" class="icon-button" @click="dismiss(toast.id)" :aria-label="t('Close')"><?= $icon('close') ?></button>
            </div>
        </template>
    </div>
</div>
<?php } ?>
</body>
</html>
