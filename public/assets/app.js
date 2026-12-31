/*
 * The webmail interface. Plain Alpine.js, no build step.
 *
 * Message bodies never touch this document: they render in a sandboxed frame
 * (frame.php) that runs no script. This file only ever puts message data on
 * the page as text.
 */
document.addEventListener('alpine:init', () => {
    const LANG = JSON.parse(document.getElementById('mail-simply-lang')?.textContent || '{}');
    const LINES = LANG.lines || {};
    const COLLAPSED_KEY = 'mail-simply:collapsed';
    // The list of starred messages, opened like a folder. No folder can have this name.
    const STARRED = '*starred';
    const APP_NAME = document.querySelector('meta[name="application-name"]')?.content || '';
    // The message bodies already sized and wired, each a document of its own.
    const preparedBodies = new WeakSet();
    const POLL_INTERVAL = 45000;
    const AUTOSAVE_INTERVAL = 30000;
    const EMAIL = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]+$/;

    /*
     * What pasted HTML may keep. The editors are part of this document, and
     * Alpine reads every attribute of what lands in it: an x-init or @click
     * copied from another page would run here. So a paste is rebuilt from
     * these lists, the way the server rebuilds a message, and nothing else
     * comes through. The server cleans it again when it is sent.
     */
    const PASTE_ELEMENTS = new Set([
        'a', 'b', 'blockquote', 'br', 'code', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li',
        'ol', 'p', 'pre', 's', 'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th',
        'thead', 'tr', 'u', 'ul',
    ]);
    const PASTE_DROPPED = new Set([
        'script', 'style', 'template', 'iframe', 'frame', 'object', 'embed', 'form', 'input', 'button', 'select',
        'textarea', 'svg', 'math', 'audio', 'video', 'canvas', 'link', 'meta', 'base', 'title', 'head', 'noscript',
    ]);
    const PASTE_ATTRIBUTES = new Set(['style', 'colspan', 'rowspan', 'alt', 'width', 'height', 'align']);
    const XHTML = 'http://www.w3.org/1999/xhtml';

    const cleanPastedHtml = (html) => {
        // Parsed into a document of its own, which runs and loads nothing.
        const source = new DOMParser().parseFromString(html, 'text/html');
        const output = source.createElement('div');

        const copy = (from, into) => {
            for (const node of from.childNodes) {
                if (node.nodeType === Node.TEXT_NODE) {
                    into.appendChild(source.createTextNode(node.nodeValue));
                    continue;
                }

                if (node.nodeType !== Node.ELEMENT_NODE || node.namespaceURI !== XHTML || PASTE_DROPPED.has(node.localName)) {
                    continue;
                }

                if (!PASTE_ELEMENTS.has(node.localName)) {
                    copy(node, into);
                    continue;
                }

                const element = source.createElement(node.localName);

                for (const attribute of node.attributes) {
                    if (PASTE_ATTRIBUTES.has(attribute.name)) {
                        element.setAttribute(attribute.name, attribute.value);
                    }
                }

                const href = node.localName === 'a' ? (node.getAttribute('href') || '').trim() : '';
                const src = node.localName === 'img' ? (node.getAttribute('src') || '').trim() : '';

                if (/^(https?:|mailto:)/i.test(href)) {
                    element.setAttribute('href', href);
                }

                if (node.localName === 'img') {
                    if (!/^(https?:\/\/|data:image\/(png|jpe?g|gif|webp);base64,)/i.test(src)) {
                        continue;
                    }

                    element.setAttribute('src', src);
                }

                copy(node, element);
                into.appendChild(element);
            }
        };

        copy(source.body, output);

        return output.innerHTML;
    };

    const translate = (text, replace = {}) => {
        let line = LINES[text] ?? text;

        for (const [name, value] of Object.entries(replace)) {
            line = line.split(':' + name).join(String(value));
        }

        return line;
    };

    /**
     * The server numbers messages folder by folder, so a message is known by
     * its folder and its number together.
     */
    const keyOf = (folder, uid) => folder + '/' + uid;

    /**
     * The folders and numbers behind the keys given: one list for each folder.
     */
    const byFolder = (keys) => {
        const folders = new Map();

        for (const key of keys) {
            const at = key.lastIndexOf('/');
            const folder = key.slice(0, at);
            folders.set(folder, [...(folders.get(folder) || []), Number(key.slice(at + 1))]);
        }

        return [...folders];
    };

    const storage = {
        read(key, fallback) {
            try {
                const value = JSON.parse(window.localStorage.getItem(key) || 'null');
                return value ?? fallback;
            } catch {
                return fallback;
            }
        },
        write(key, value) {
            try {
                window.localStorage.setItem(key, JSON.stringify(value));
            } catch {
                // Private mode, full storage: only a convenience is lost.
            }
        },
    };

    const escapeHtml = (text) => String(text)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const textToHtml = (text) => String(text).split(/\n{2,}/)
        .map((paragraph) => '<p>' + escapeHtml(paragraph).replace(/\n/g, '<br>') + '</p>')
        .join('');

    /**
     * Parse typed recipients: "Name <a@b.c>", "a@b.c", several separated by
     * commas, semicolons or line breaks. Commas inside quotes stay.
     */
    const parseAddresses = (text) => {
        const entries = [];
        let current = '';
        let quoted = false;
        let angle = false;

        for (const char of String(text)) {
            if (char === '"') quoted = !quoted;
            if (char === '<') angle = true;
            if (char === '>') angle = false;

            if (!quoted && !angle && (char === ',' || char === ';' || char === '\n')) {
                entries.push(current);
                current = '';
                continue;
            }

            current += char;
        }

        entries.push(current);

        return entries.map((entry) => entry.trim()).filter(Boolean).map((entry) => {
            const match = entry.match(/^(.*?)<([^<>]+)>\s*$/);

            if (match) {
                return { name: match[1].trim().replace(/^"(.*)"$/, '$1'), email: match[2].trim() };
            }

            return { name: '', email: entry.replace(/^mailto:/i, '') };
        });
    };

    const ROLE_NAMES = { inbox: 'Inbox', starred: 'Starred', drafts: 'Drafts', sent: 'Sent', junk: 'Junk', trash: 'Trash', archive: 'Archive' };

    let toastId = 0;

    Alpine.data('mailSimply', () => ({
        csrf: document.querySelector('meta[name="csrf-token"]').content,
        lang: LANG.code || 'en',
        languages: LANG.languages || {},
        address: '',
        settings: { name: '', signature: '', html: true, language: null, trusted: [] },
        limits: { pageSize: 50, attachments: 26214400, recipients: 100 },
        quota: null,
        folders: [],
        collapsed: storage.read(COLLAPSED_KEY, {}),
        folder: null,
        foldersOpen: false,
        dropTarget: null,

        messages: [],
        page: 1,
        pages: 1,
        total: null,
        selected: [],
        lastSelected: null,
        query: '',
        activeQuery: '',
        searchBody: false,
        filterUnread: false,
        filterFlagged: false,
        listLoading: false,
        listError: '',
        listToken: 0,

        view: 'list',
        // The key of the message open in the reader.
        opened: null,
        message: null,
        messageLoading: false,
        messageToken: 0,
        blocked: 0,
        remoteAllowed: false,
        plainView: false,
        frameHtml: true,
        shownFrame: '',
        frameObserver: null,
        bodyWatch: null,

        composer: null,
        autosaveTimer: null,
        suggestTimer: null,
        settingsForm: null,
        folderDialog: null,
        problemsDialog: null,
        question: null,
        // A press that began in a dialog and ended beside it, as selecting text can, does not close it.
        pressedOutside: false,
        toasts: [],

        async init() {
            // The message shown is a document of its own, and is told the theme.
            document.addEventListener('themechange', ({ detail }) => {
                const shown = this.$refs.frame?.contentDocument?.documentElement;

                if (shown) {
                    shown.dataset.theme = detail;
                }
            });

            const params = new URLSearchParams(window.location.search);

            // A mail server may take its time, but not behind a loading screen.
            window.setTimeout(() => document.querySelector('.app-loading')?.classList.add('is-slow'), 8000);
            window.setTimeout(() => this.reveal(false), 20000);

            try {
                const session = await this.api('session');
                this.address = session.address;
                this.settings = session.settings;
                this.limits = session.limits;
                this.quota = session.quota;
                this.folders = session.folders;
                Alpine.effect(() => { document.title = this.pageTitle(); });
                this.$watch('frameUrl()', () => this.watchBody());
            } catch (error) {
                this.reveal(false);
                this.toast(error.message, 'error');
                return;
            }

            this.loadingStep(this.t('Loading your messages'), 80);

            const requested = params.get('folder');
            const inbox = this.folders.find((item) => item.role === 'inbox') || this.folders.find((item) => item.selectable);
            const initial = requested && (requested === STARRED || this.folders.some((item) => item.id === requested)) ? requested : inbox?.id;

            this.query = this.activeQuery = params.get('q') || '';
            this.page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);

            if (initial) {
                this.folder = initial;
                await this.loadList();
            }

            const uid = parseInt(params.get('uid') || '', 10);

            if (uid > 0) {
                this.openMessage({ folder: params.get('in') || this.folder, uid });
            }

            if (params.get('compose') !== null) {
                this.composeMailto('mailto:' + (params.get('to') || ''));
            }

            this.reveal();
            window.setInterval(() => this.poll(), POLL_INTERVAL);
            window.addEventListener('popstate', () => window.location.reload());
            window.addEventListener('beforeunload', (event) => {
                if (this.composer?.dirty) {
                    event.preventDefault();
                    event.returnValue = '';
                }
            });
        },

        t: translate,

        // ---- Loading screen ----

        loadingStep(text, percent) {
            const screen = document.querySelector('.app-loading');

            if (screen) {
                screen.querySelector('.app-loading-step').textContent = text;
                screen.style.setProperty('--percent', percent);
                screen.classList.toggle('is-full', percent === 100);
            }
        },

        // The loading screen makes way for the app. That waits for the fonts, so
        // that nothing is seen to jump, unless they are slow to come. When
        // loading failed there is nothing to finish, and the app opens at once.
        async reveal(complete = true) {
            const root = document.documentElement;
            const pause = (time) => new Promise((resolve) => window.setTimeout(resolve, time));

            if (complete) {
                await this.$nextTick();
                await Promise.race([document.fonts.ready, pause(1500)]);
                this.loadingStep(this.t('Your mailbox is ready'), 100);
                await pause(400);
            }

            if (root.classList.contains('is-loading')) {
                root.classList.replace('is-loading', 'is-opening');
                await pause(700);
                root.classList.remove('is-opening');
                document.querySelector('.app-loading')?.remove();
            }
        },

        // ---- Server ----

        async api(action, params = {}, body = null) {
            const query = new URLSearchParams({ action, ...params });
            const response = await fetch('api.php?' + query.toString(), {
                method: body === null ? 'GET' : 'POST',
                credentials: 'same-origin',
                headers: body === null
                    ? { Accept: 'application/json' }
                    : { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf },
                body: body === null ? undefined : JSON.stringify(body),
            });

            let payload = null;

            try {
                payload = await response.json();
            } catch {
                payload = null;
            }

            if (response.status === 401) {
                this.sessionEnded(payload?.error);
            }

            if (!response.ok || payload === null || 'error' in payload) {
                throw new Error(payload?.error || this.t('Something went wrong. Try again.'));
            }

            return payload.data;
        },

        // ---- Questions ----

        /**
         * Ask before going on, in a dialog of the app's own. Resolves to null
         * when the answer is no; otherwise to true, or to what was typed when
         * the question has a field. No button has the focus at first, so a
         * stray Enter answers nothing.
         */
        ask(text, { title = this.t('Are You Sure?'), yes, danger = false, field = null, value = '' }) {
            return new Promise((resolve) => {
                this.question = { title, text, yes, danger, field, value, resolve };
                this.$nextTick(() => {
                    this.$refs.question.showModal();
                    (field ? this.$refs.questionField : this.$refs.question).focus();
                });
            });
        },

        answer(value) {
            const question = this.question;

            if (!question) {
                return;
            }

            this.$refs.question.close();
            this.question = null;
            question.resolve(value);
        },

        sessionEnded(message) {
            if (this.composer?.dirty) {
                // Keep what was written on screen; reloading would lose it.
                this.toast(message || this.t('Your session has ended. Sign in again.'), 'error', null, 0);
                return;
            }

            window.setTimeout(() => window.location.reload(), 1500);
        },

        syncUrl() {
            const params = new URLSearchParams();

            if (this.folder) params.set('folder', this.folder);

            for (const [folder, [uid]] of byFolder(this.opened ? [this.opened] : [])) {
                if (folder !== this.folder) params.set('in', folder);
                params.set('uid', String(uid));
            }

            if (this.page > 1) params.set('page', String(this.page));
            if (this.activeQuery) params.set('q', this.activeQuery);

            const url = window.location.pathname + (params.toString() ? '?' + params.toString() : '');

            if (url !== window.location.pathname + window.location.search) {
                window.history.replaceState(null, '', url);
            }
        },

        // ---- Folders ----

        currentFolder() {
            return this.folder === STARRED ? this.starredFolder() : this.findFolder(this.folder);
        },

        findFolder(id) {
            return this.folders.find((item) => item.id === id) || null;
        },

        starredFolder() {
            return { id: STARRED, name: 'Starred', path: this.t('Starred'), role: 'starred', depth: 0, parent: null, selectable: true, unread: 0, total: this.folder === STARRED ? this.total : null };
        },

        folderName(item) {
            return item.role && ROLE_NAMES[item.role] && item.depth === 0 ? this.t(ROLE_NAMES[item.role]) : item.name;
        },

        hasChildren(item) {
            return this.folders.some((candidate) => candidate.parent === item.id);
        },

        visibleFolders() {
            const hidden = new Set();
            const visible = this.folders.filter((item) => {
                if (item.parent && (hidden.has(item.parent) || this.collapsed[item.parent])) {
                    hidden.add(item.id);
                    return false;
                }

                return true;
            });

            // Starred comes after the inbox and the folders in it.
            const next = visible.findIndex((item) => item.depth === 0 && item.role !== 'inbox');
            visible.splice(next < 0 ? visible.length : next, 0, this.starredFolder());

            return visible;
        },

        toggleCollapsed(id) {
            this.collapsed = { ...this.collapsed, [id]: !this.collapsed[id] };
            storage.write(COLLAPSED_KEY, this.collapsed);
        },

        moveTargets(from = this.folder) {
            return this.folders.filter((item) => item.selectable && item.id !== from);
        },

        isTrashLike() {
            return ['trash', 'junk'].includes(this.currentFolder()?.role);
        },

        isStarredList() {
            return this.folder === STARRED;
        },

        // Whether the list may show the draft just saved, sent or discarded.
        listsDrafts() {
            return this.isStarredList() || this.currentFolder()?.role === 'drafts';
        },

        isDraft(message) {
            return this.findFolder(message?.folder)?.role === 'drafts';
        },

        async openFolder(id) {
            this.foldersOpen = false;

            if (id === this.folder && !this.activeQuery) {
                this.closeMessage();
                return this.reloadList(true);
            }

            this.folder = id;
            this.query = this.activeQuery = '';
            this.filterUnread = this.filterFlagged = false;
            this.total = null;
            this.messages = [];
            this.pages = 1;
            this.closeMessage();
            await this.reloadList(true);
        },

        async refreshFolders() {
            try {
                const data = await this.api('folders');
                this.folders = data.folders;
                this.quota = data.quota;
            } catch (error) {
                this.toast(error.message, 'error');
            }
        },

        quotaRatio() {
            return this.quota && this.quota.limit > 0 ? this.quota.used / this.quota.limit : 0;
        },

        openFolderDialog(mode) {
            const current = this.currentFolder();

            this.folderDialog = {
                mode,
                name: mode === 'rename' ? current?.name || '' : '',
                parent: mode === 'create' && current && !current.role ? current.id : '',
                error: '',
                saving: false,
            };
        },

        async submitFolderDialog() {
            const dialog = this.folderDialog;
            dialog.saving = true;
            dialog.error = '';

            try {
                if (dialog.mode === 'create') {
                    const result = await this.api('folder-create', {}, { name: dialog.name, parent: dialog.parent || null });
                    await this.refreshFolders();
                    this.folderDialog = null;
                    await this.openFolder(result.id);
                } else {
                    const result = await this.api('folder-rename', {}, { folder: this.folder, name: dialog.name });
                    this.folder = result.id;
                    await this.refreshFolders();
                    this.folderDialog = null;
                    this.syncUrl();
                }
            } catch (error) {
                dialog.error = error.message;
                dialog.saving = false;
            }
        },

        async deleteFolder() {
            const current = this.currentFolder();

            if (!current || !await this.ask(this.t('Delete the folder ":name" and every message in it?', { name: current.name }), { yes: this.t('Delete'), danger: true })) {
                return;
            }

            try {
                await this.api('folder-delete', {}, { folder: current.id });
                await this.refreshFolders();
                const inbox = this.folders.find((item) => item.role === 'inbox');
                await this.openFolder(inbox?.id || this.folders[0]?.id);
            } catch (error) {
                this.toast(error.message, 'error');
            }
        },

        // ---- Message list ----

        search() {
            this.activeQuery = this.query.trim();
            this.closeMessage();
            this.reloadList(true);
        },

        /** How many rows stand in for the messages of a folder that is loading: none for one known to be empty. */
        placeholderRows() {
            return this.listLoading && !this.messages.length ? Math.min(this.currentFolder()?.total ?? 20, 20) : 0;
        },

        async reloadList(resetPage) {
            if (resetPage) {
                this.page = 1;
            }

            this.selected = [];
            await this.loadList();
        },

        async goToPage(page) {
            this.page = Math.max(1, Math.min(this.pages, page));
            this.selected = [];
            await this.loadList();
            document.querySelector('.messages')?.scrollTo({ top: 0 });
        },

        async loadList(silent = false) {
            if (!this.folder) {
                return;
            }

            const token = ++this.listToken;

            if (!silent) {
                this.listLoading = true;
                this.listError = '';
            }

            try {
                const params = { page: String(this.page) };

                if (!this.isStarredList()) params.folder = this.folder;

                if (this.activeQuery) params.q = this.activeQuery;
                if (this.activeQuery && this.searchBody) params.body = '1';
                if (this.filterUnread) params.unread = '1';
                if (this.filterFlagged) params.flagged = '1';

                const data = await this.api(this.isStarredList() ? 'starred' : 'messages', params);

                if (token !== this.listToken) {
                    return;
                }

                this.messages = data.messages.map((message) => ({ ...message, key: keyOf(message.folder, message.uid) }));
                this.page = data.page;
                this.pages = data.pages;
                this.total = data.total;
                this.selected = this.selected.filter((key) => this.messages.some((message) => message.key === key));
                this.listError = '';
            } catch (error) {
                if (token === this.listToken && !silent) {
                    this.messages = [];
                    this.listError = error.message;
                }
            } finally {
                if (token === this.listToken) {
                    this.listLoading = false;
                    this.syncUrl();
                }
            }
        },

        listStatus() {
            if (this.activeQuery) {
                return this.t(':count found', { count: this.total });
            }

            const folder = this.currentFolder();

            if (!folder || folder.total === null) {
                return '';
            }

            return folder.unread > 0
                ? this.t(':total messages, :unread unread', { total: folder.total, unread: folder.unread })
                : this.t(folder.total === 1 ? ':total message' : ':total messages', { total: folder.total });
        },

        correspondent(message) {
            const role = this.findFolder(message.folder)?.role;
            const people = role === 'sent' || role === 'drafts' ? message.to : message.from;
            const names = people.map((person) => person.name || person.email);

            if (!names.length) {
                return role === 'drafts' ? this.t('(no recipient)') : this.t('Unknown sender');
            }

            return (role === 'sent' || role === 'drafts' ? this.t('To:') + ' ' : '') + names.join(', ');
        },

        toggleSelect(key, event) {
            const index = this.messages.findIndex((message) => message.key === key);

            if (event?.shiftKey && this.lastSelected !== null) {
                const from = this.messages.findIndex((message) => message.key === this.lastSelected);
                const [start, end] = from < index ? [from, index] : [index, from];
                const range = this.messages.slice(start, end + 1).map((message) => message.key);
                this.selected = [...new Set([...this.selected, ...range])];
            } else if (this.selected.includes(key)) {
                this.selected = this.selected.filter((candidate) => candidate !== key);
            } else {
                this.selected = [...this.selected, key];
            }

            this.lastSelected = key;
        },

        toggleAll(on) {
            this.selected = on ? this.messages.map((message) => message.key) : [];
        },

        allSelected() {
            return this.messages.length > 0 && this.selected.length === this.messages.length;
        },

        someSelected() {
            return this.selected.length > 0 && this.selected.length < this.messages.length;
        },

        selectedAllFlagged() {
            return this.selected.length > 0 && this.selected.every((key) => this.messages.find((message) => message.key === key)?.flags.flagged);
        },

        async flagSelected(flag, on) {
            await this.setFlag([...this.selected], flag, on);
        },

        async setFlag(keys, flag, on) {
            const previous = new Map();

            for (const message of this.messages) {
                if (keys.includes(message.key)) {
                    previous.set(message.key, message.flags[flag]);

                    if (flag === 'seen' && message.flags.seen !== on) {
                        this.adjustUnread(message.folder, on ? -1 : 1);
                    }

                    message.flags[flag] = on;
                }
            }

            if (this.message && keys.includes(this.message.key)) {
                this.message.flags[flag] = on;
            }

            try {
                for (const [folder, uids] of byFolder(keys)) {
                    await this.api('flag', {}, { folder, uids, flag, on });
                }
            } catch (error) {
                for (const message of this.messages) {
                    if (previous.has(message.key)) {
                        message.flags[flag] = previous.get(message.key);
                    }
                }

                this.toast(error.message, 'error');
                this.refreshFolders();
            }
        },

        toggleFlag(message) {
            this.setFlag([message.key], 'flagged', !message.flags.flagged);
        },

        adjustUnread(folderId, delta) {
            const folder = this.folders.find((item) => item.id === folderId);

            if (folder && folder.unread !== null) {
                folder.unread = Math.max(0, folder.unread + delta);
            }
        },

        async markAllRead() {
            try {
                await this.api('mark-all-read', {}, { folder: this.folder });
                this.messages.forEach((message) => { message.flags.seen = true; });
                const folder = this.currentFolder();

                if (folder) {
                    folder.unread = 0;
                }
            } catch (error) {
                this.toast(error.message, 'error');
            }
        },

        async moveSelected(target) {
            await this.moveKeys([...this.selected], target);
        },

        async deleteSelected() {
            await this.deleteKeys([...this.selected]);
        },

        async moveKeys(keys, target) {
            const moving = byFolder(keys).filter(([folder]) => folder !== target);
            const moved = moving.flatMap(([folder, uids]) => uids.map((uid) => keyOf(folder, uid)));

            if (!moved.length) {
                return;
            }

            const next = this.nextAfter(moved);
            const destination = this.findFolder(target);

            try {
                for (const [folder, uids] of moving) {
                    await this.api('move', {}, { folder, uids, target });
                }

                const name = this.folderName(destination || { name: target });
                this.toast(this.t(moved.length === 1 ? 'Moved to :folder.' : ':count messages moved to :folder.', { folder: name, count: moved.length }));
            } catch (error) {
                this.listFailed(error);
                return;
            }

            // A starred message keeps its star in another folder, and its place in the list.
            if (this.isStarredList() && !['trash', 'junk'].includes(destination?.role)) {
                if (moved.includes(this.opened)) {
                    this.closeMessage();
                }

                this.selected = [];
                this.refreshFolders();
                this.loadList(true);
            } else {
                this.removeFromList(moved, next);
            }
        },

        async deleteKeys(keys) {
            if (!keys.length) {
                return;
            }

            if (this.isTrashLike() && !await this.ask(this.t(keys.length === 1 ? 'Delete this message forever?' : 'Delete :count messages forever?', { count: keys.length }), { yes: this.t('Delete Forever'), danger: true })) {
                return;
            }

            const next = this.nextAfter(keys);
            let permanent = false;

            try {
                for (const [folder, uids] of byFolder(keys)) {
                    ({ permanent } = await this.api('delete', {}, { folder, uids }));
                }

                this.toast(permanent
                    ? this.t(keys.length === 1 ? 'Message deleted.' : ':count messages deleted.', { count: keys.length })
                    : this.t(keys.length === 1 ? 'Moved to the trash.' : ':count messages moved to the trash.', { count: keys.length }));
                this.removeFromList(keys, next);
            } catch (error) {
                this.listFailed(error);
            }
        },

        // With messages of several folders, some may be done before one fails.
        listFailed(error) {
            this.toast(error.message, 'error');

            if (this.isStarredList()) {
                this.refreshFolders();
                this.loadList(true);
            }
        },

        /**
         * The message to open once the given ones are gone: the next older
         * one, or the newer one when they were at the end.
         */
        nextAfter(keys) {
            if (!this.message || !keys.includes(this.message.key)) {
                return null;
            }

            const index = this.messages.findIndex((message) => message.key === this.message.key);
            const rest = this.messages.filter((message) => !keys.includes(message.key));
            const after = this.messages.slice(index + 1).find((message) => !keys.includes(message.key));

            return after ?? rest[rest.length - 1] ?? null;
        },

        removeFromList(keys, next) {
            this.messages = this.messages.filter((message) => !keys.includes(message.key));
            this.selected = this.selected.filter((key) => !keys.includes(key));

            this.total = Math.max(0, this.total - keys.length);

            if (this.message && keys.includes(this.message.key)) {
                if (next && window.matchMedia('(min-width: 960px)').matches) {
                    this.openMessage(next);
                } else {
                    this.closeMessage();
                }
            }

            this.refreshFolders();

            if (!this.messages.length && this.page > 1) {
                this.goToPage(this.page - 1);
            } else if (this.messages.length < 5 && this.pages > this.page) {
                this.loadList(true);
            }
        },

        async emptyFolder() {
            const folder = this.currentFolder();

            if (!folder || !await this.ask(this.t('Delete every message in :folder forever?', { folder: this.folderName(folder) }), { yes: this.t('Delete Forever'), danger: true })) {
                return;
            }

            try {
                await this.api('empty', {}, { folder: folder.id });
                this.closeMessage();
                this.messages = [];
                await this.refreshFolders();
                await this.reloadList(true);
            } catch (error) {
                this.toast(error.message, 'error');
            }
        },

        dragStart(event, message) {
            const keys = this.selected.includes(message.key) ? [...this.selected] : [message.key];
            event.dataTransfer.setData('application/x-mail-simply', JSON.stringify({ folder: this.folder, keys }));
            event.dataTransfer.effectAllowed = 'move';
        },

        dropOn(item, event) {
            this.dropTarget = null;
            let data = null;

            try {
                data = JSON.parse(event.dataTransfer.getData('application/x-mail-simply') || 'null');
            } catch {
                data = null;
            }

            if (!data || !item.selectable || data.folder !== this.folder) {
                return;
            }

            if (item.id === STARRED) {
                this.setFlag(data.keys, 'flagged', true);
            } else {
                this.moveKeys(data.keys, item.id);
            }
        },

        async poll() {
            if (document.hidden) {
                return;
            }

            try {
                const { counts } = await this.api('poll');
                let changed = false;

                for (const folder of this.folders) {
                    const count = counts[folder.id];

                    if (!count) {
                        continue;
                    }

                    if ((folder.id === this.folder || this.isStarredList()) && (count.total !== folder.total || count.uidnext !== folder.uidnext)) {
                        changed = true;
                    }

                    folder.total = count.total;
                    folder.unread = count.unread;
                    folder.uidnext = count.uidnext;
                }


                if (changed && this.page === 1 && !this.listLoading) {
                    this.loadList(true);
                }
            } catch {
                // A missed poll is caught up by the next one.
            }
        },

        // "Inbox (4) - you@example.com - upsimply mail", as mail apps have it: the
        // folder with the count it has in the sidebar, or the open message.
        pageTitle() {
            const folder = this.currentFolder();
            let place = '';

            if (this.message) {
                place = this.message.subject || this.t('(no subject)');
            } else if (this.activeQuery) {
                place = this.t('Search Results');
            } else if (folder) {
                const count = { drafts: folder.total, sent: 0, trash: 0 }[folder.role] ?? folder.unread;
                place = this.folderName(folder) + (count > 0 ? ' (' + count + ')' : '');
            }

            return [place, this.address, APP_NAME].filter(Boolean).join(' - ');
        },

        // ---- Reading ----

        async openMessage({ folder, uid }) {
            const token = ++this.messageToken;
            const key = keyOf(folder, uid);
            this.opened = key;
            this.view = 'reader';
            this.messageLoading = true;
            this.blocked = 0;
            this.plainView = false;
            this.syncUrl();

            // The list knows who wrote, when and about what, so that is shown
            // at once; the rest is still to come, and stays hidden until then.
            // The body is asked for alongside, unless it may come with images
            // from the web: whether it does is for the server to say.
            const listed = this.messages.find((item) => item.key === key);

            if (listed && this.message?.key !== key) {
                this.remoteAllowed = false;
                this.message = {
                    ...listed, flags: { ...listed.flags }, cc: [], bcc: [], replyTo: [], attachments: [], unsubscribe: null,
                    partial: true, bodyWaits: this.isTrusted(listed.from[0]?.email),
                };
                this.$nextTick(() => document.querySelector('.reader-pane')?.scrollTo({ top: 0 }));
            }

            try {
                const message = await this.api('message', { folder, uid: String(uid) });

                if (token !== this.messageToken) {
                    return;
                }

                this.remoteAllowed = message.trusted;
                this.message = { ...message, key, partial: true };

                if (listed && !listed.flags.seen) {
                    listed.flags.seen = true;
                    this.adjustUnread(folder, -1);
                }

                // The attachments take their place above the body first.
                await this.drawn();

                if (token === this.messageToken && this.message) {
                    this.message.partial = false;
                }
            } catch (error) {
                if (token === this.messageToken) {
                    this.toast(error.message, 'error');
                    this.closeMessage();
                }
            } finally {
                if (token === this.messageToken) {
                    this.messageLoading = false;
                }
            }
        },

        openedIndex() {
            return this.messages.findIndex((message) => message.key === this.opened);
        },

        /** Which message of the folder is open, counted over all pages; 0 when it is not in the list. */
        openedPosition() {
            const index = this.openedIndex();

            return index < 0 ? 0 : (this.page - 1) * this.limits.pageSize + index + 1;
        },

        canStep(direction) {
            const index = this.openedIndex();

            return index >= 0 && (Boolean(this.messages[index + direction])
                || (!this.listLoading && (direction > 0 ? this.page < this.pages : this.page > 1)));
        },

        /** Opens the message after (1) or before (-1) the one that is open, over the edge of the page too. */
        async stepMessage(direction) {
            if (!this.canStep(direction)) {
                return;
            }

            const opened = this.opened;
            let target = this.messages[this.openedIndex() + direction];

            if (!target) {
                await this.goToPage(this.page + direction);
                target = this.opened === opened ? this.messages.at(direction > 0 ? 0 : -1) : null;
            }

            if (target) {
                this.openMessage(target);
                this.$nextTick(() => document.querySelector('.message.active')?.scrollIntoView({ block: 'nearest' }));
            }
        },

        closeMessage() {
            this.messageToken++;
            this.opened = null;
            this.message = null;
            this.messageLoading = false;
            this.shownFrame = '';
            this.view = 'list';
            this.frameObserver?.disconnect();
            this.syncUrl();
        },

        frameUrl() {
            if (!this.message) {
                return 'about:blank';
            }

            // Until then the frame is left as it is, out of sight.
            if (this.message.bodyWaits) {
                return this.shownFrame || 'about:blank';
            }

            const params = new URLSearchParams({ folder: this.message.folder, uid: String(this.message.uid) });

            if (this.remoteAllowed) params.set('remote', '1');
            if (this.plainView) params.set('plain', '1');

            return 'frame.php?' + params.toString();
        },

        /**
         * Resolves once the latest changes are on the page. Alpine shows an
         * element in the frame after the change that calls for it, and with a
         * timer in a tab that is not looked at, where no frames are drawn.
         */
        async drawn() {
            await this.$nextTick();
            await new Promise((resolve) => (document.visibilityState === 'visible' ? window.requestAnimationFrame(resolve) : window.setTimeout(resolve)));
        },

        /** Whether the body of the open message is loaded, sized and to be seen. */
        bodyShown() {
            return Boolean(this.message) && !this.message.partial && this.shownFrame === this.frameUrl();
        },

        /**
         * A frame is loaded once its pictures are, and the text is not to wait
         * for a slow one: what is there after a moment is shown.
         */
        watchBody() {
            window.clearInterval(this.bodyWatch);
            this.bodyWatch = window.setInterval(() => {
                const frame = this.$refs.frame;

                if (!this.message || this.bodyShown()) {
                    window.clearInterval(this.bodyWatch);
                } else if (frame?.contentDocument?.readyState === 'interactive') {
                    this.frameLoaded(frame);
                }
            }, 500);
        },

        /**
         * Size the frame to its content, and take over mailto: links so they
         * open here instead of in whatever the system has for mail. Only then
         * is the body shown, with all that lies around it, so that nothing is
         * seen to move.
         */
        async frameLoaded(frame) {
            const url = this.frameUrl();

            if (!this.message || this.message.bodyWaits) {
                return;
            }

            let doc = null;

            try {
                doc = frame.contentDocument;
            } catch {
                doc = null;
            }

            // The browser's own page, when there was no answer at all.
            if (!doc || !doc.body) {
                this.shownFrame = url;
                return;
            }

            // What was in the frame before, or is seen to already.
            if (doc.URL !== new URL(url, document.baseURI).href || preparedBodies.has(doc)) {
                return;
            }

            preparedBodies.add(doc);

            const meta = doc.querySelector('meta[name="mail-simply-blocked"]');
            this.blocked = meta ? parseInt(meta.content, 10) || 0 : 0;
            this.frameHtml = doc.documentElement.dataset.body !== 'plain';
            doc.documentElement.dataset.theme = document.documentElement.dataset.theme;

            // Measured on the body: a document is never shorter than its frame,
            // so a frame sized by it could grow but not shrink back.
            const resize = () => {
                frame.style.height = Math.ceil(Math.max(40, doc.body.getBoundingClientRect().height, doc.body.scrollHeight)) + 'px';
            };

            resize();
            this.frameObserver?.disconnect();

            if (window.ResizeObserver) {
                this.frameObserver = new ResizeObserver(resize);
                this.frameObserver.observe(doc.body);
            }

            doc.addEventListener('load', resize, true);
            doc.addEventListener('click', (event) => {
                const link = event.target.closest ? event.target.closest('a[href]') : null;

                if (link && /^mailto:/i.test(link.getAttribute('href'))) {
                    event.preventDefault();
                    this.composeMailto(link.getAttribute('href'));
                }
            });

            // Its letters may still change to their own font, and the lines with them.
            await Promise.race([doc.fonts.ready, new Promise((resolve) => window.setTimeout(resolve, 500))]);
            await this.drawn();

            if (frame.contentDocument === doc) {
                resize();
                this.shownFrame = url;
            }
        },

        allowRemote() {
            this.remoteAllowed = true;
        },

        isTrusted(sender) {
            const address = (sender || '').toLowerCase();

            return this.settings.trusted.some((trusted) => address === trusted || address.endsWith('@' + trusted.replace(/^@/, '')));
        },

        async trustSender() {
            const sender = this.message?.from[0]?.email;

            if (!sender) {
                return;
            }

            try {
                const result = await this.api('trust', {}, { sender });
                this.settings.trusted = result.trusted;
                this.remoteAllowed = true;
            } catch (error) {
                this.toast(error.message, 'error');
            }
        },

        togglePlain() {
            this.plainView = !this.plainView;
        },

        markUnread() {
            if (this.message) {
                this.setFlag([this.message.key], 'seen', false);
                this.closeMessage();
            }
        },

        moveMessage(role, target = null) {
            const destination = target ?? this.folders.find((item) => item.role === role)?.id;

            if (!destination) {
                this.toast(this.t('This mailbox has no junk folder.'), 'error');
                return;
            }

            this.moveKeys([this.message.key], destination);
        },

        deleteMessage() {
            if (this.message) {
                this.deleteKeys([this.message.key]);
            }
        },

        attachmentUrl(part, inline = false) {
            if (!this.message) {
                return '#';
            }

            const params = new URLSearchParams({ folder: this.message.folder, uid: String(this.message.uid), part });

            if (inline) {
                params.set('inline', '1');
            }

            return 'attachment.php?' + params.toString();
        },

        recipientRows() {
            if (!this.message) {
                return [];
            }

            const format = (list) => list.map((person) => person.name ? person.name + ' <' + person.email + '>' : person.email).join(', ');
            const rows = [];

            if (this.message.to.length) rows.push({ label: this.t('To:'), value: format(this.message.to) });
            if (this.message.cc.length) rows.push({ label: this.t('Cc:'), value: format(this.message.cc) });
            if (this.message.bcc.length) rows.push({ label: this.t('Bcc:'), value: format(this.message.bcc) });

            const from = this.message.from[0]?.email;

            if (this.message.replyTo.length && this.message.replyTo[0].email !== from) {
                rows.push({ label: this.t('Reply to:'), value: format(this.message.replyTo) });
            }

            return rows;
        },

        // ---- Writing ----

        blankComposer(mode) {
            return {
                mode,
                to: [],
                cc: [],
                bcc: [],
                typing: { to: '', cc: '', bcc: '' },
                show: { cc: false, bcc: false },
                subject: '',
                html: this.settings.html,
                text: '',
                attachments: [],
                inReplyTo: null,
                references: null,
                source: null,
                draft: null,
                dirty: false,
                sending: false,
                saving: false,
                status: '',
                suggestions: [],
                suggestFor: null,
                suggestIndex: 0,
                dragging: false,
            };
        },

        signatureHtml() {
            return this.settings.signature ? '<div class="signature">' + this.settings.signature + '</div>' : '';
        },

        signatureText() {
            if (!this.settings.signature) {
                return '';
            }

            const holder = document.createElement('div');
            holder.innerHTML = this.settings.signature;

            return holder.innerText.trim();
        },

        async compose(mode = 'new', message = null, preset = {}) {
            // The page stays in use beside the composer, so another message can
            // be started from it: the one being written goes to Drafts first.
            if (this.composer) {
                if (mode === 'draft' && this.showsDraft(this.composer.draft)) {
                    (this.composer.html ? this.$refs.editor : this.$refs.plainEditor)?.focus();
                    return;
                }

                await this.closeComposer();
                await this.$nextTick();

                if (this.composer) {
                    return;
                }
            }

            this.stopAutosave();
            this.composer = Object.assign(this.blankComposer(mode), preset);

            // The reactive proxy, not the plain object: changes made through
            // anything else would never reach the page.
            const composer = this.composer;
            composer.show.cc = composer.cc.length > 0;
            composer.show.bcc = composer.bcc.length > 0;

            let body = '<p><br></p>' + this.signatureHtml();
            let text = '\n\n' + (this.settings.signature ? '-- \n' + this.signatureText() + '\n' : '');

            if (message) {
                composer.status = this.t('Loading…');

                try {
                    const prefill = await this.api('compose', {
                        mode,
                        folder: message.folder,
                        uid: String(message.uid),
                        tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
                    });

                    if (this.composer !== composer) {
                        return;
                    }

                    Object.assign(composer, {
                        to: prefill.to,
                        cc: prefill.cc,
                        bcc: prefill.bcc,
                        subject: prefill.subject,
                        inReplyTo: prefill.inReplyTo,
                        references: prefill.references,
                        source: prefill.source,
                        draft: prefill.draft,
                        attachments: prefill.attachments.map((file) => ({ ...file, key: file.id, progress: 100, error: null })),
                    });

                    composer.show.cc = composer.cc.length > 0;
                    composer.show.bcc = composer.bcc.length > 0;

                    if (mode === 'draft') {
                        composer.html = prefill.html !== null;
                        body = prefill.html ?? '';
                        text = prefill.text ?? '';
                    } else {
                        body = '<p><br></p>' + (this.settings.signature ? this.signatureHtml() : '') + '<br>' + prefill.quoteHtml;
                        text = '\n\n' + (this.settings.signature ? '-- \n' + this.signatureText() + '\n\n' : '') + prefill.quoteText;
                    }
                } catch (error) {
                    this.toast(error.message, 'error');

                    if (this.composer === composer) {
                        this.composer = null;
                    }

                    return;
                }

                composer.status = '';
            }

            composer.text = text;
            this.$nextTick(() => {
                if (this.$refs.editor) {
                    this.$refs.editor.innerHTML = body;
                }

                const focusTarget = composer.to.length === 0 ? document.getElementById('field-to') : (composer.html ? this.$refs.editor : this.$refs.plainEditor);
                focusTarget?.focus();

                if (focusTarget && focusTarget === this.$refs.editor) {
                    const range = document.createRange();
                    range.setStart(this.$refs.editor, 0);
                    range.collapse(true);
                    const selection = window.getSelection();
                    selection.removeAllRanges();
                    selection.addRange(range);
                } else if (focusTarget === this.$refs.plainEditor) {
                    this.$refs.plainEditor.setSelectionRange(0, 0);
                    this.$refs.plainEditor.scrollTop = 0;
                }
            });

            this.autosaveTimer = window.setInterval(() => this.autosave(), AUTOSAVE_INTERVAL);
        },

        composeTo(person) {
            this.compose('new', null, { to: [{ name: person.name || '', email: person.email }] });
        },

        composeMailto(href) {
            let url = null;

            try {
                url = new URL(href);
            } catch {
                return;
            }

            const to = parseAddresses(decodeURIComponent(url.pathname || ''));
            const preset = { to };

            for (const [key, value] of url.searchParams) {
                const name = key.toLowerCase();

                if (name === 'subject') preset.subject = value;
                if (name === 'cc') preset.cc = parseAddresses(value);
                if (name === 'bcc') preset.bcc = parseAddresses(value);
                if (name === 'to') preset.to = [...to, ...parseAddresses(value)];
            }

            this.compose('new', null, preset);
        },

        touch() {
            if (this.composer) {
                this.composer.dirty = true;
            }
        },

        validEmail(email) {
            return EMAIL.test(email);
        },

        commitRecipient(kind) {
            const composer = this.composer;

            if (!composer) {
                return;
            }

            const typed = composer.typing[kind];

            if (typed.trim() !== '') {
                composer[kind] = [...composer[kind], ...parseAddresses(typed)];
                composer.typing[kind] = '';
                this.touch();
            }

            if (composer.suggestFor === kind) {
                composer.suggestions = [];
                composer.suggestFor = null;
            }
        },

        removeRecipient(kind, index) {
            this.composer[kind].splice(index, 1);
            this.touch();
        },

        recipientKey(event, kind) {
            const composer = this.composer;
            const open = composer.suggestFor === kind && composer.suggestions.length > 0;

            if (open && event.key === 'ArrowDown') {
                event.preventDefault();
                composer.suggestIndex = (composer.suggestIndex + 1) % composer.suggestions.length;
                return;
            }

            if (open && event.key === 'ArrowUp') {
                event.preventDefault();
                composer.suggestIndex = (composer.suggestIndex - 1 + composer.suggestions.length) % composer.suggestions.length;
                return;
            }

            if (open && (event.key === 'Enter' || event.key === 'Tab')) {
                event.preventDefault();
                this.pickSuggestion(kind, composer.suggestions[composer.suggestIndex]);
                return;
            }

            if (event.key === 'Escape' && open) {
                event.stopPropagation();
                composer.suggestions = [];
                return;
            }

            if ((event.key === 'Enter' || event.key === ',' || event.key === ';') && composer.typing[kind].trim() !== '') {
                event.preventDefault();
                this.commitRecipient(kind);
                return;
            }

            if (event.key === 'Backspace' && composer.typing[kind] === '' && composer[kind].length) {
                composer[kind].pop();
                this.touch();
            }
        },

        suggest(kind) {
            const composer = this.composer;
            const query = composer.typing[kind].trim();
            window.clearTimeout(this.suggestTimer);

            if (query.length < 1) {
                composer.suggestions = [];
                return;
            }

            this.suggestTimer = window.setTimeout(async () => {
                try {
                    const results = await this.api('contacts', { q: query });
                    const taken = new Set([...composer.to, ...composer.cc, ...composer.bcc].map((entry) => entry.email.toLowerCase()));

                    if (this.composer === composer && composer.typing[kind].trim() === query) {
                        composer.suggestions = results.filter((entry) => !taken.has(entry.email.toLowerCase()));
                        composer.suggestFor = kind;
                        composer.suggestIndex = 0;
                    }
                } catch {
                    // Completion is a convenience.
                }
            }, 150);
        },

        pickSuggestion(kind, item) {
            this.composer[kind] = [...this.composer[kind], { name: item.name, email: item.email }];
            this.composer.typing[kind] = '';
            this.composer.suggestions = [];
            this.composer.suggestFor = null;
            this.touch();
            document.getElementById('field-' + kind)?.focus();
        },

        format(command, value = null) {
            document.execCommand(command, false, value);
            this.$refs.editor?.focus();
            this.touch();
        },

        /**
         * The dialog takes the focus, and with it the place in the text the
         * link is for, so that is put back first.
         */
        async insertLink() {
            const editor = this.$refs.editor;
            const selection = window.getSelection();
            const range = selection.rangeCount && editor.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
            const url = (await this.ask('', { title: this.t('Insert Link'), yes: this.t('Insert Link'), field: this.t('Link Address'), value: 'https://' }) || '').trim();

            if (!/^(https?:\/\/.|mailto:.)/i.test(url)) {
                return;
            }

            editor.focus();

            if (range) {
                selection.removeAllRanges();
                selection.addRange(range);
            }

            if (selection.isCollapsed) {
                this.format('insertHTML', '<a href="' + escapeHtml(url) + '">' + escapeHtml(url) + '</a>');
            } else {
                this.format('createLink', url);
            }
        },

        /**
         * Keep Alpine out of an editor: whatever is put into it later -- a
         * quoted message, a paste -- is content, never directives to run.
         * The element's own bindings are in place by the next tick, and
         * Alpine skips everything under an element marked this way.
         */
        sealEditor(element) {
            this.$nextTick(() => {
                element._x_ignore = true;
            });
        },

        /**
         * Formatted text pasted into an editor goes in rebuilt from the
         * elements and attributes mail has a use for, and nothing else.
         * Plain text is left to the browser.
         */
        pasteHtml(event) {
            const html = event.clipboardData?.getData('text/html');

            if (!html) {
                return;
            }

            event.preventDefault();
            document.execCommand('insertHTML', false, cleanPastedHtml(html));
        },

        /**
         * Images pasted from the clipboard go into the text as data: URLs;
         * sending turns them into parts of the message.
         */
        pasteInto(event) {
            const files = [...(event.clipboardData?.files || [])].filter((file) => file.type.startsWith('image/'));

            if (!files.length) {
                this.pasteHtml(event);
                return;
            }

            event.preventDefault();

            for (const file of files) {
                if (file.size > 2 * 1024 * 1024) {
                    this.addFiles([file]);
                    continue;
                }

                const reader = new FileReader();
                reader.onload = () => {
                    document.execCommand('insertImage', false, reader.result);
                    this.touch();
                };
                reader.readAsDataURL(file);
            }
        },

        async togglePlainCompose() {
            const composer = this.composer;

            if (composer.html) {
                if (this.$refs.editor.innerText.trim() !== '' && !await this.ask(this.t('Switching to plain text removes formatting and images. Continue?'), { yes: this.t('Continue') })) {
                    return;
                }

                composer.text = this.$refs.editor.innerText.replace(/\n{3,}/g, '\n\n');
                composer.html = false;
            } else {
                composer.html = true;
                this.$nextTick(() => {
                    this.$refs.editor.innerHTML = textToHtml(composer.text);
                });
            }

            this.touch();
        },

        addFiles(fileList) {
            const composer = this.composer;
            const files = [...fileList];

            for (const file of files) {
                const used = composer.attachments.reduce((sum, item) => sum + (item.error ? 0 : item.size), 0);

                if (used + file.size > this.limits.attachments) {
                    this.toast(this.t('The attachments are larger than the :size allowed.', { size: this.bytes(this.limits.attachments) }), 'error');
                    continue;
                }

                const entry = { key: 'k' + Math.random().toString(36).slice(2), id: null, name: file.name, size: file.size, type: file.type, progress: 0, error: null };
                composer.attachments.push(entry);
                this.upload(file, composer.attachments[composer.attachments.length - 1]);
            }

            this.touch();
        },

        upload(file, entry) {
            const form = new FormData();
            form.append('file', file);

            const request = new XMLHttpRequest();
            request.open('POST', 'upload.php');
            request.setRequestHeader('X-CSRF-Token', this.csrf);
            request.upload.onprogress = (event) => {
                if (event.lengthComputable) {
                    entry.progress = Math.min(99, Math.round(event.loaded / event.total * 100));
                }
            };
            request.onload = () => {
                let payload = null;

                try {
                    payload = JSON.parse(request.responseText);
                } catch {
                    payload = null;
                }

                if (request.status === 200 && payload?.data) {
                    entry.id = payload.data.id;
                    entry.size = payload.data.size;
                    entry.progress = 100;
                } else {
                    entry.error = payload?.error || this.t('Upload failed');
                    entry.progress = 100;
                }
            };
            request.onerror = () => {
                entry.error = this.t('Upload failed');
                entry.progress = 100;
            };
            request.send(form);
        },

        /**
         * Files dragged in are attached. Anything else is left to the browser:
         * text moved within the editor, or a message on its way to a folder.
         */
        dragFiles(event) {
            if (event.dataTransfer?.types.includes('Files')) {
                event.preventDefault();
                this.composer.dragging = true;
            }
        },

        dropFiles(event) {
            this.composer.dragging = false;

            if (event.dataTransfer?.files?.length) {
                event.preventDefault();
                this.addFiles(event.dataTransfer.files);
            }
        },

        removeAttachment(index) {
            const [removed] = this.composer.attachments.splice(index, 1);

            if (removed?.id?.startsWith('u:')) {
                this.api('discard-upload', {}, { id: removed.id.slice(2) }).catch(() => {});
            }

            this.touch();
        },

        uploading() {
            return this.composer?.attachments.some((file) => !file.error && file.progress < 100);
        },

        payload() {
            const composer = this.composer;

            return {
                to: composer.to,
                cc: composer.cc,
                bcc: composer.bcc,
                subject: composer.subject,
                html: composer.html ? this.$refs.editor.innerHTML : null,
                text: composer.html ? null : composer.text,
                attachments: composer.attachments.filter((file) => file.id && !file.error).map((file) => file.id),
                inReplyTo: composer.inReplyTo,
                references: composer.references,
                source: composer.source,
                draft: composer.draft,
            };
        },

        hasContent() {
            const composer = this.composer;
            const body = composer.html ? (this.$refs.editor?.innerText || '') : composer.text;

            return composer.to.length + composer.cc.length + composer.bcc.length > 0
                || composer.subject.trim() !== ''
                || composer.attachments.length > 0
                || body.replace(/--\s[\s\S]*$/, '').trim() !== '';
        },

        async send() {
            const composer = this.composer;

            for (const kind of ['to', 'cc', 'bcc']) {
                this.commitRecipient(kind);
            }

            const all = [...composer.to, ...composer.cc, ...composer.bcc];

            if (!all.length) {
                this.toast(this.t('Add at least one recipient.'), 'error');
                document.getElementById('field-to')?.focus();
                return;
            }

            const invalid = all.find((entry) => !this.validEmail(entry.email));

            if (invalid) {
                this.toast(this.t('":address" is not a valid address.', { address: invalid.email }), 'error');
                return;
            }

            if (composer.subject.trim() === '' && !await this.ask(this.t('Send this message without a subject?'), { yes: this.t('Send Anyway') })) {
                return;
            }

            const body = composer.html ? this.$refs.editor.innerText : composer.text;
            const mentionsAttachment = /\b(attach(ed|ment)|enclosed|csatol|mellékel)/i.test(body.split(/\n>|\n-- \n/)[0]);

            if (mentionsAttachment && !composer.attachments.length && !await this.ask(this.t('You mention an attachment, but nothing is attached. Send anyway?'), { yes: this.t('Send Anyway') })) {
                return;
            }

            composer.sending = true;
            composer.status = this.t('Sending…');
            this.stopAutosave();

            try {
                const result = await this.api('send', {}, this.payload());
                this.composer = null;
                if (result.savedToSent) {
                    this.toast(this.t('Message sent.'), 'success');
                } else {
                    this.toast(this.t('Message sent, but no copy could be saved in Sent.'), 'error', this.problemsAction());
                }

                if (composer.source) {
                    const source = keyOf(composer.source.folder, composer.source.uid);
                    const flag = composer.source.mode === 'forward' ? 'forwarded' : 'answered';

                    for (const message of [this.message, ...this.messages]) {
                        if (message?.key === source) {
                            message.flags[flag] = true;
                        }
                    }
                }

                await this.refreshFolders();

                if (this.showsDraft(composer.draft)) {
                    this.closeMessage();
                }

                if (this.listsDrafts() || this.currentFolder()?.role === 'sent') {
                    this.loadList(true);
                }
            } catch (error) {
                if (this.composer === composer) {
                    composer.sending = false;
                    composer.status = '';
                    this.autosaveTimer = window.setInterval(() => this.autosave(), AUTOSAVE_INTERVAL);
                }

                this.toast(error.message, 'error', this.problemsAction(), 10000);
            }
        },

        async saveDraft(quiet) {
            const composer = this.composer;

            if (!composer || composer.saving || composer.sending) {
                return false;
            }

            if (this.uploading()) {
                if (!quiet) {
                    this.toast(this.t('Wait for the attachments to finish uploading.'), 'error');
                }

                return false;
            }

            composer.saving = true;
            composer.status = this.t('Saving…');

            try {
                const replaced = composer.draft;
                const draft = await this.api('draft', {}, this.payload());
                composer.draft = draft;
                composer.dirty = false;
                composer.status = this.t('Draft saved at :time', { time: new Date().toLocaleTimeString(this.lang, { hour: '2-digit', minute: '2-digit' }) });

                if (this.listsDrafts()) {
                    this.loadList(true);
                }

                // Each save replaces the last: the reader shows the new one.
                if (draft.uid && this.showsDraft(replaced)) {
                    this.openMessage(draft);
                }

                this.refreshFolders();

                return true;
            } catch (error) {
                composer.status = '';

                if (!quiet) {
                    this.toast(error.message, 'error');
                }

                return false;
            } finally {
                composer.saving = false;
            }
        },

        showsDraft(draft) {
            return Boolean(draft && this.message?.key === keyOf(draft.folder, draft.uid));
        },

        autosave() {
            if (this.composer?.dirty && !this.composer.sending && this.hasContent()) {
                this.saveDraft(true);
            }
        },

        stopAutosave() {
            window.clearInterval(this.autosaveTimer);
            this.autosaveTimer = null;
        },

        /**
         * Closing keeps what was written, as a draft; only Discard throws it
         * away.
         */
        async closeComposer() {
            const composer = this.composer;

            if (!composer || composer.closing || composer.sending) {
                return;
            }

            composer.closing = true;

            // A save already on its way is waited for, not taken for a failed one.
            while (composer.saving) {
                await new Promise((resolve) => window.setTimeout(resolve, 100));
            }

            composer.closing = false;

            if (this.composer !== composer) {
                return;
            }

            if (composer.dirty && this.hasContent()) {
                composer.closing = true;
                const saved = await this.saveDraft(false);
                composer.closing = false;

                if (!saved) {
                    if (!await this.ask(this.t('The draft could not be saved. Close anyway and lose it?'), { yes: this.t('Close Anyway'), danger: true })) {
                        return;
                    }
                } else {
                    this.toast(this.t('Saved to Drafts.'));
                }
            }

            this.stopAutosave();
            this.composer = null;
        },

        async discardComposer() {
            const composer = this.composer;

            if (!composer) {
                return;
            }

            if ((composer.dirty || composer.draft) && this.hasContent() && !await this.ask(this.t('Discard this message?'), { yes: this.t('Discard'), danger: true })) {
                return;
            }

            this.stopAutosave();
            this.composer = null;

            for (const file of composer.attachments) {
                if (file.id?.startsWith('u:')) {
                    this.api('discard-upload', {}, { id: file.id.slice(2) }).catch(() => {});
                }
            }

            if (composer.draft) {
                try {
                    await this.api('discard-draft', {}, { draft: composer.draft });

                    if (this.showsDraft(composer.draft)) {
                        this.closeMessage();
                    }

                    if (this.listsDrafts()) {
                        this.loadList(true);
                    }

                    this.refreshFolders();
                } catch (error) {
                    this.toast(error.message, 'error');
                }
            }
        },

        // ---- Settings ----

        openSettings() {
            this.settingsForm = {
                name: this.settings.name || '',
                signature: this.settings.signature || '',
                format: this.settings.html ? 'html' : 'plain',
                language: this.settings.language || '',
                trusted: [...this.settings.trusted],
                saving: false,
            };
        },

        async saveSettings() {
            const form = this.settingsForm;
            form.saving = true;
            const languageChanged = (form.language || null) !== (this.settings.language || null);

            try {
                this.settings = await this.api('settings', {}, {
                    name: form.name,
                    signature: this.$refs.signatureEditor?.innerHTML || '',
                    html: form.format === 'html',
                    language: form.language || null,
                    trusted: form.trusted,
                });

                this.settingsForm = null;

                if (languageChanged) {
                    await this.reloadIn(form.language);
                    return;
                }

                this.toast(this.t('Settings saved.'), 'success');
            } catch (error) {
                form.saving = false;
                this.toast(error.message, 'error');
            }
        },

        async switchLanguage(language) {
            if (language === this.lang) {
                return;
            }

            try {
                this.settings = await this.api('settings', {}, { language });
                await this.reloadIn(language);
            } catch (error) {
                this.toast(error.message, 'error');
            }
        },

        /**
         * Load the page again in another language, or with none in the
         * browser's own. The choice made on the sign-in page gives way to this
         * one, and a message being written goes to Drafts first.
         */
        async reloadIn(language) {
            document.cookie = 'lang=' + (language || '') + '; path=/; samesite=lax; max-age=' + (language ? 31536000 : 0);
            await this.closeComposer();

            if (!this.composer) {
                window.location.reload();
            }
        },

        // ---- Problems ----

        async openProblems() {
            this.problemsDialog = { loading: true, clearing: false, items: [] };

            try {
                const items = await this.api('problems');

                if (this.problemsDialog) {
                    this.problemsDialog.items = items;
                    this.problemsDialog.loading = false;
                }
            } catch (error) {
                this.problemsDialog = null;
                this.toast(error.message, 'error');
            }
        },

        async clearProblems() {
            const dialog = this.problemsDialog;
            dialog.clearing = true;

            try {
                await this.api('clear-problems', {}, {});
                dialog.items = [];
            } catch (error) {
                this.toast(error.message, 'error');
            } finally {
                dialog.clearing = false;
            }
        },

        // The toast button that leads from a failed send to its record.
        problemsAction() {
            return { label: this.t('Details'), run: () => this.openProblems() };
        },

        // ---- Keyboard ----

        shortcut(event) {
            const target = event.target;
            const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.isContentEditable;

            if (event.key === 'Escape') {
                if (this.composer || this.settingsForm || this.folderDialog || this.problemsDialog || this.question) {
                    return;
                }

                if (typing && target === this.$refs.search) {
                    target.blur();
                    return;
                }

                if (this.message) {
                    this.closeMessage();
                }

                return;
            }

            if (typing || this.composer || this.settingsForm || this.folderDialog || this.problemsDialog || this.question || event.metaKey || event.ctrlKey || event.altKey) {
                return;
            }

            const actions = {
                c: () => this.compose(),
                r: () => this.message && !this.isDraft(this.message) && this.compose('reply', this.message),
                a: () => this.message && !this.isDraft(this.message) && this.compose('replyAll', this.message),
                f: () => this.message && !this.isDraft(this.message) && this.compose('forward', this.message),
                s: () => this.message && this.toggleFlag(this.message),
                u: () => this.message && this.closeMessage(),
                '/': () => this.$refs.search?.focus(),
                '#': () => this.message && this.deleteMessage(),
                Delete: () => this.message ? this.deleteMessage() : (this.selected.length && this.deleteSelected()),
                j: () => this.openedIndex() < 0 ? this.messages[0] && this.openMessage(this.messages[0]) : this.stepMessage(1),
                k: () => this.stepMessage(-1),
            };

            const action = actions[event.key];

            if (action) {
                event.preventDefault();
                action();
            }
        },

        // ---- Toasts ----

        toast(text, kind = 'info', action = null, timeout = null) {
            const id = ++toastId;
            this.toasts.push({ id, text, kind, action });
            const delay = timeout ?? (kind === 'error' ? 8000 : 4000);

            if (delay > 0) {
                window.setTimeout(() => this.dismiss(id), delay);
            }
        },

        dismiss(id) {
            this.toasts = this.toasts.filter((toast) => toast.id !== id);
        },

        // ---- Formatting ----

        shortDate(iso) {
            if (!iso) {
                return '';
            }

            const date = new Date(iso);
            const now = new Date();

            if (date.toDateString() === now.toDateString()) {
                return date.toLocaleTimeString(this.lang, { hour: '2-digit', minute: '2-digit' });
            }

            if (date.getFullYear() === now.getFullYear()) {
                return date.toLocaleDateString(this.lang, { month: 'short', day: 'numeric' });
            }

            return date.toLocaleDateString(this.lang, { year: 'numeric', month: 'short', day: 'numeric' });
        },

        longDate(iso) {
            return iso ? new Date(iso).toLocaleString(this.lang, { dateStyle: 'medium', timeStyle: 'short' }) : '';
        },

        bytes(size) {
            if (size >= 1073741824) return (size / 1073741824).toFixed(1) + ' GB';
            if (size >= 1048576) return (size / 1048576).toFixed(1) + ' MB';
            if (size >= 1024) return Math.round(size / 1024) + ' KB';

            return size + ' B';
        },

        extension(name) {
            const match = String(name).match(/\.([a-z0-9]{1,5})$/i);

            return match ? match[1].toUpperCase() : 'FILE';
        },
    }));
});
