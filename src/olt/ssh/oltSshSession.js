const { Client } = require('ssh2');
const logger = require('../../utils/logger.js');
const zte = require('./zteCli.js');

// Old ZTE firmware only speaks legacy SSH algorithms. They are enabled for this
// connection only; nothing is changed globally on the server.
const LEGACY_ALGORITHMS = {
    kex: { append: ['diffie-hellman-group14-sha1', 'diffie-hellman-group1-sha1'] },
    cipher: { append: ['aes128-cbc', 'aes192-cbc', 'aes256-cbc', '3des-cbc'] },
    serverHostKey: { append: ['ssh-rsa'] },
    hmac: { append: ['hmac-sha1'] }
};

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;
const MORE_RE = /--More--/;
const SETTLE_MS = 40;

class OltCliError extends Error {
    constructor(message, detail = {}) {
        super(message);
        this.name = 'OltCliError';
        Object.assign(this, detail);
    }
}

function clean(text) {
    return text
        .replace(ANSI_RE, '')
        .replace(/--More--[^\r\n\x08]*/g, '')
        .replace(/[ \x08]*\x08[ \x08]*/g, '')
        .replace(/\r\n?/g, '\n');
}

// One persistent interactive CLI session to one OLT. Commands are strictly
// serialized, because the OLT CLI is a single stream.
class OltSshSession {
    constructor({
        id, host, port = 22, username, password, enablePassword = null,
        legacy = true, cli = zte, idleMs = 5 * 60 * 1000,
        connectTimeoutMs = 20000, commandTimeoutMs = 20000
    }) {
        this.id = id;
        this.opts = { host, port, username, password, enablePassword, legacy, connectTimeoutMs };
        this.cli = cli;
        this.idleMs = idleMs;
        this.commandTimeoutMs = commandTimeoutMs;

        this.client = null;
        this.stream = null;
        this.rx = '';
        this.waiter = null;
        this.connecting = null;
        this.queue = Promise.resolve();
        this.idleTimer = null;
        this.closing = false;
        this.meta = {};                       // per-session cache (e.g. which config command works)
        this.pending = 0;                     // queued + running jobs (used to keep background reads polite)
    }

    get connected() {
        return !!this.stream && !this.closing;
    }

    // ---------------------------------------------------------- public API

    // Runs one command and resolves { output, result }. `result` is the parsed
    // %Error / %Code classification, so callers decide what an error means.
    run(command, { timeoutMs = this.commandTimeoutMs, allowWrite = false } = {}) {
        return this._enqueue(() => this._runNow(command, timeoutMs, allowWrite));
    }

    // Holds the session for a whole sequence of commands (a configuration
    // plan), so nothing else can interleave. `exec` accepts any command.
    transaction(fn) {
        return this._enqueue(async () => {
            await this._ensureConnected();
            clearTimeout(this.idleTimer);

            const exec = (command, timeoutMs = this.commandTimeoutMs) => {
                this.cli.assertSingleLine(command);
                return this._exec(command, timeoutMs);
            };

            try {
                return await fn({ exec });
            } finally {
                this._armIdleTimer();
            }
        });
    }

    isBusy() {
        return this.pending > 0 || !!this.connecting;
    }

    _enqueue(work) {
        this.pending++;
        const job = this.queue.then(work);
        this.queue = job.catch(() => {}).finally(() => { this.pending--; });
        return job;
    }

    close() {
        this.closing = true;
        clearTimeout(this.idleTimer);
        this._failWaiter(new OltCliError('SSH session closed'));
        try { this.client?.end(); } catch { /* already closed */ }
        this.client = null;
        this.stream = null;
        this.connecting = null;
        this.closing = false;
    }

    // --------------------------------------------------------- internals

    async _runNow(command, timeoutMs, allowWrite) {
        this.cli.assertSingleLine(command);

        if (!allowWrite && !this.cli.isReadOnly(command)) {
            throw new OltCliError(`Refusing non read-only command: ${command.split(' ')[0]}`);
        }

        await this._ensureConnected();
        clearTimeout(this.idleTimer);

        try {
            return await this._exec(command, timeoutMs);
        } finally {
            this._armIdleTimer();
        }
    }

    _armIdleTimer() {
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => {
            logger.info('OLT-SSH', `[${this.id}] idle, closing session`);
            this.close();
        }, this.idleMs);
        this.idleTimer.unref?.();
    }

    _ensureConnected() {
        if (this.connected) return Promise.resolve();
        if (!this.connecting) {
            this.connecting = this._connect().finally(() => { this.connecting = null; });
        }
        return this.connecting;
    }

    _connect() {
        const { host, port, username, password, legacy, connectTimeoutMs } = this.opts;

        return new Promise((resolve, reject) => {
            const client = new Client();
            let settled = false;

            const fail = (err) => {
                if (settled) return;
                settled = true;
                try { client.end(); } catch { /* ignore */ }
                this.client = null;
                this.stream = null;
                reject(err instanceof OltCliError ? err : new OltCliError(`SSH connect failed: ${err.message}`));
            };

            client.on('error', (err) => {
                if (!settled) return fail(err);
                logger.warn('OLT-SSH', `[${this.id}] connection error: ${err.message}`);
                this._onDropped();
            });
            client.on('close', () => {
                if (!settled) return fail(new Error('connection closed during login'));
                this._onDropped();
            });

            client.on('ready', () => {
                client.shell({ term: 'vt100', rows: 50, cols: 200 }, async (err, stream) => {
                    if (err) return fail(err);

                    this.client = client;
                    this.stream = stream;
                    this.rx = '';
                    stream.on('data', (chunk) => this._onData(chunk));
                    stream.on('close', () => this._onDropped());

                    try {
                        await this._login();
                        await this._prepare();
                        settled = true;
                        logger.info('OLT-SSH', `[${this.id}] session ready`);
                        resolve();
                    } catch (e) {
                        fail(e);
                    }
                });
            });

            client.connect({
                host, port, username, password,
                readyTimeout: connectTimeoutMs,
                keepaliveInterval: 15000,
                keepaliveCountMax: 3,
                tryKeyboard: true,
                ...(legacy ? { algorithms: LEGACY_ALGORITHMS } : {})
            });

            // Some ZTE firmware asks for the password via keyboard-interactive.
            client.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => {
                finish(prompts.map(() => password));
            });
        });
    }

    // Waits for the first prompt. Also answers an in-shell Username:/Password:
    // prompt, which some firmware shows even after SSH authentication.
    async _login() {
        const { username, password } = this.opts;
        const sent = { user: false, pass: false };

        const prompt = await this._waitFor((text) => {
            const tail = text.replace(/\s+$/, '');
            if (!sent.user && /(user(name)?|login)\s*:$/i.test(tail)) {
                sent.user = true;
                this._write(username);
                return null;
            }
            if (!sent.pass && /password\s*:$/i.test(tail)) {
                sent.pass = true;
                this._write(password);
                return null;
            }
            return this.cli.promptOf(lastLine(text));
        }, this.opts.connectTimeoutMs, 'login prompt');

        if (this.cli.isUserMode(prompt)) {
            await this._enable();
        }
    }

    async _enable() {
        const { enablePassword } = this.opts;

        if (!enablePassword) {
            throw new OltCliError('OLT is in user mode (">") and no enable password is configured');
        }

        this.rx = '';
        this._write('enable');

        let answered = false;
        const prompt = await this._waitFor((text) => {
            const tail = text.replace(/\s+$/, '');
            if (!answered && /password\s*:$/i.test(tail)) {
                answered = true;
                this._write(enablePassword);
                return null;
            }
            return this.cli.promptOf(lastLine(text));
        }, 10000, 'enable prompt');

        if (this.cli.isUserMode(prompt)) {
            throw new OltCliError('Enable failed (wrong enable password?)');
        }
    }

    // Best effort: turn paging off. Rejection is fine, --More-- is handled anyway.
    async _prepare() {
        try {
            await this._exec(this.cli.commands.disablePaging(), 8000);
        } catch (err) {
            logger.warn('OLT-SSH', `[${this.id}] could not disable paging: ${err.message}`);
        }
    }

    async _exec(command, timeoutMs) {
        this.rx = '';
        this._write(command);

        const text = await this._waitFor(
            (t) => (this.cli.promptOf(lastLine(t)) ? t : null),
            timeoutMs,
            `output of "${command}"`
        );

        const lines = text.split('\n');
        if (lines.length && lines[0].trim().endsWith(command.trim())) lines.shift();   // echo
        const prompt = this.cli.promptOf(lastLine(text));
        while (lines.length && this.cli.promptOf(lines[lines.length - 1])) lines.pop(); // prompt

        const output = lines.join('\n').replace(/^\n+|\s+$/g, '');

        return { output, result: this.cli.classify(output), prompt };
    }

    _write(line) {
        this.stream.write(`${line}\r`);
    }

    _onData(chunk) {
        const text = chunk.toString('latin1');

        if (MORE_RE.test(text)) {
            this.stream?.write(' ');
        }

        this.rx += text;
        this._check();
    }

    // Resolves the active waiter once its test passes and the stream went quiet.
    _waitFor(test, timeoutMs, label) {
        return new Promise((resolve, reject) => {
            const waiter = {
                test, resolve, reject, settle: null,
                timer: setTimeout(() => {
                    this._failWaiter(new OltCliError(`Timed out waiting for ${label}`, { timeout: true }));
                }, timeoutMs)
            };
            this.waiter = waiter;
            this._check();
        });
    }

    _check() {
        const waiter = this.waiter;
        if (!waiter) return;

        clearTimeout(waiter.settle);
        const text = clean(this.rx);
        const hit = waiter.test(text);

        if (!hit) return;

        const length = this.rx.length;
        waiter.settle = setTimeout(() => {
            if (this.waiter !== waiter || this.rx.length !== length) return;
            clearTimeout(waiter.timer);
            this.waiter = null;
            waiter.resolve(hit);
        }, SETTLE_MS);
    }

    _failWaiter(err) {
        const waiter = this.waiter;
        if (!waiter) return;
        clearTimeout(waiter.timer);
        clearTimeout(waiter.settle);
        this.waiter = null;
        waiter.reject(err);
    }

    _onDropped() {
        if (!this.stream && !this.client) return;
        this.stream = null;
        this.client = null;
        clearTimeout(this.idleTimer);
        this._failWaiter(new OltCliError('SSH session dropped'));
    }
}

function lastLine(text) {
    const lines = text.split('\n');
    return lines[lines.length - 1];
}

module.exports = { OltSshSession, OltCliError };
