<?php

declare(strict_types=1);

namespace MailSimply;

/**
 * Slows password guessing at the login form down to a crawl.
 *
 * Failed sign-ins are counted per address and per client over a window of a
 * quarter of an hour. Past either limit the form refuses at once, without
 * asking the mail server, until the oldest failures age out. Signing in
 * clears the address's count. The counts are small files named after a hash
 * of what they count, so the directory reveals no address.
 *
 * A sign-in claims its attempt before the mail server is asked ({@see
 * attempt()}), counted and checked under one lock: requests sent side by side
 * cannot all pass a check that none of them has yet failed. A sign-in that
 * works gives its claim back.
 *
 * The client is REMOTE_ADDR. Behind a proxy that is the proxy, and every
 * visitor shares one count: let the web server set the real address (nginx's
 * real_ip module), or turn the per-client limit off.
 */
final class LoginThrottle
{
    private const int WINDOW = 900;

    /**
     * @param  int  $perAddress  failures one address may have in the window; 0 for no limit
     * @param  int  $perClient  failures one client may have in the window; 0 for no limit
     */
    public function __construct(
        private readonly string $directory,
        private readonly int $perAddress,
        private readonly int $perClient,
    ) {}

    public function blocked(string $address, string $client): bool
    {
        return ($this->perAddress > 0 && count($this->failures('address', strtolower($address))) >= $this->perAddress)
            || ($this->perClient > 0 && $client !== '' && count($this->failures('client', $client)) >= $this->perClient);
    }

    /**
     * Claim a sign-in attempt for the address from the client, or refuse it
     * because either is past its limit. The claim stands as a failure unless
     * {@see succeeded()} or {@see withdraw()} takes it back.
     */
    public function attempt(string $address, string $client): bool
    {
        $address = strtolower($address);

        if (! $this->claim('address', $address, $this->perAddress)) {
            return false;
        }

        if ($client !== '' && ! $this->claim('client', $client, $this->perClient)) {
            $this->record('address', $address, -1);

            return false;
        }

        if (random_int(1, 50) === 1) {
            $this->prune();
        }

        return true;
    }

    /**
     * Take a claimed attempt back: the mail server could not be asked, so
     * nothing was guessed.
     */
    public function withdraw(string $address, string $client): void
    {
        $this->record('address', strtolower($address), -1);

        if ($client !== '') {
            $this->record('client', $client, -1);
        }
    }

    public function failed(string $address, string $client): void
    {
        $this->record('address', strtolower($address));

        if ($client !== '') {
            $this->record('client', $client);
        }

        // Now and then, rather than on every request: the directory can grow
        // large while someone is guessing.
        if (random_int(1, 50) === 1) {
            $this->prune();
        }
    }

    /**
     * Count a failure against the client alone: a sign-on link that did not
     * redeem names no address to hold it against.
     */
    public function clientFailed(string $client): void
    {
        if ($client !== '') {
            $this->record('client', $client);
        }
    }

    /**
     * A sign-in that worked clears the address's count, and gives back the
     * attempt it claimed from the client's.
     */
    public function succeeded(string $address, string $client = ''): void
    {
        @unlink($this->file('address', strtolower($address)));

        if ($client !== '') {
            $this->record('client', $client, -1);
        }
    }

    /**
     * Remove counts whose failures have all aged out.
     */
    public function prune(): void
    {
        foreach (glob($this->directory.'/*') ?: [] as $file) {
            if (time() - (int) @filemtime($file) > self::WINDOW) {
                @unlink($file);
            }
        }
    }

    /**
     * @return list<int>
     */
    private function failures(string $kind, string $subject): array
    {
        return self::recent((string) @file_get_contents($this->file($kind, $subject)));
    }

    /**
     * Count one more against the subject unless it is at its limit already,
     * as one step: nothing else can count between the check and the write.
     *
     * @param  int  $limit  0 for no limit
     */
    private function claim(string $kind, string $subject, int $limit): bool
    {
        return $this->update($kind, $subject, static function (array $failures) use ($limit): ?array {
            return $limit > 0 && count($failures) >= $limit ? null : [...$failures, time()];
        });
    }

    /**
     * @param  int  $change  1 to count a failure, -1 to take the latest one back
     */
    private function record(string $kind, string $subject, int $change = 1): void
    {
        $this->update($kind, $subject, static function (array $failures) use ($change): array {
            return $change > 0 ? [...$failures, time()] : array_slice($failures, 0, -1);
        });
    }

    /**
     * Rewrite a count under its lock. The callback is given the failures
     * still inside the window and returns what to keep, or null to leave the
     * count as it is; whether it wrote is what comes back.
     *
     * @param  callable(list<int>): ?array<int, int>  $change
     */
    private function update(string $kind, string $subject, callable $change): bool
    {
        if (! is_dir($this->directory) && ! @mkdir($this->directory, 0700, true) && ! is_dir($this->directory)) {
            Log::error('The login throttle directory cannot be created.', ['directory' => $this->directory]);

            // Counting is broken, not the sign-in: the mail server's own
            // limits still stand behind this one.
            return true;
        }

        $handle = @fopen($this->file($kind, $subject), 'c+');

        if ($handle === false) {
            return true;
        }

        try {
            flock($handle, LOCK_EX);
            $failures = $change(self::recent((string) stream_get_contents($handle)));

            if ($failures === null) {
                return false;
            }

            ftruncate($handle, 0);
            rewind($handle);
            fwrite($handle, implode("\n", array_slice($failures, -100)));

            return true;
        } finally {
            flock($handle, LOCK_UN);
            fclose($handle);
        }
    }

    /**
     * The failure times in a count that are still inside the window.
     *
     * @return list<int>
     */
    private static function recent(string $contents): array
    {
        $cutoff = time() - self::WINDOW;

        return array_values(array_filter(
            array_map(intval(...), preg_split('/\s+/', trim($contents), -1, PREG_SPLIT_NO_EMPTY) ?: []),
            static fn (int $time): bool => $time > $cutoff,
        ));
    }

    private function file(string $kind, string $subject): string
    {
        return $this->directory.'/'.$kind.'-'.hash('sha256', $subject);
    }
}
