<?php

declare(strict_types=1);

use MailSimply\Imap\AuthenticationFailed;
use MailSimply\Imap\Client;
use MailSimply\Log;
use MailSimply\LoginThrottle;
use MailSimply\Mailbox;
use MailSimply\Session;

$config = require dirname(__DIR__).'/bootstrap.php';

mail_simply_headers();

$session = new Session($config);
$session->start();

$fail = static function (string $error, string $address): never {
    $_SESSION['login'] = ['error' => $error, 'address' => mb_substr($address, 0, 254)];
    header('Location: ./');
    exit;
};

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST' || ! $config->bool('login.enabled')) {
    header('Location: ./');
    exit;
}

// Lower-cased, as the mail server reads it: the address becomes the sender of
// everything this session writes.
$address = mb_strtolower(trim((string) ($_POST['address'] ?? '')));
$password = (string) ($_POST['password'] ?? '');
$expected = (string) ($_SESSION['login_csrf'] ?? '');

if ($expected === '' || ! hash_equals($expected, (string) ($_POST['csrf'] ?? ''))) {
    $fail('The form expired. Try again.', $address);
}

// A bare user name is completed with the configured domain.
$domain = $config->string('login.domain');

if ($address !== '' && ! str_contains($address, '@') && $domain !== '') {
    $address .= '@'.$domain;
}

if ($address === '' || $password === '' || strlen($address) > 254 || strlen($password) > 1024) {
    $fail('Enter your email address and password.', $address);
}

$throttle = new LoginThrottle($config->string('storage.throttle'), $config->int('login.max_attempts'), $config->int('login.max_attempts_per_client'));
$client = (string) ($_SERVER['REMOTE_ADDR'] ?? '');

// The attempt is counted before the mail server is asked, so guesses sent
// side by side cannot all get through on a count none of them has added to.
if (! $throttle->attempt($address, $client)) {
    $fail('Too many failed sign-in attempts. Wait a few minutes and try again.', $address);
}

try {
    $imap = Client::connect(Mailbox::serverOptions($config, 'imap'));
    $imap->identify($config->bool('imap.forward_client') ? $client : '');
    $imap->authenticate($address, $password);
    $imap->logout();
} catch (AuthenticationFailed) {
    $fail('The email address or password is incorrect.', $address);
} catch (Throwable $e) {
    // Nothing was guessed: the attempt is given back.
    $throttle->withdraw($address, $client);
    Log::error('Signing in with a password failed.', ['address' => $address, 'error' => $e->getMessage()]);
    $fail('The mail server cannot be reached right now. Try again in a moment.', $address);
}

$throttle->succeeded($address, $client);
$session->signIn($address, '', $password);

header('Location: ./');
