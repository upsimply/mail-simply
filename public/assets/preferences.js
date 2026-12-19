/*
 * The theme, on the sign-in page and in the app alike. Loaded in the head and
 * not deferred, so the page is never painted in one theme and then the other.
 *
 * A choice is kept in a cookie, which the server writes into the page as
 * data-theme. Until there is one, the page follows the system.
 */
(() => {
    'use strict';

    const root = document.documentElement;
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    let chosen = 'theme' in root.dataset;

    const apply = (theme) => {
        // Everything changes colour at once, not each thing at its own pace.
        root.classList.add('no-transition');
        root.dataset.theme = theme;
        document.querySelectorAll('[data-theme-choice]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme)));
        document.dispatchEvent(new CustomEvent('themechange', { detail: theme }));
        requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('no-transition')));
    };

    const choose = (theme) => {
        chosen = true;
        document.cookie = 'theme=' + theme + '; path=/; max-age=31536000; samesite=lax' + (window.location.protocol === 'https:' ? '; secure' : '');
        apply(theme);
    };

    if (!chosen) {
        root.dataset.theme = system.matches ? 'dark' : 'light';
    }

    system.addEventListener('change', () => chosen || apply(system.matches ? 'dark' : 'light'));
    document.addEventListener('DOMContentLoaded', () => apply(root.dataset.theme));

    document.addEventListener('click', (event) => {
        const choice = event.target.closest('[data-theme-choice]');

        if (choice) {
            choose(choice.dataset.themeChoice);
        }

        // An address already typed comes along when the language is changed.
        const language = event.target.closest('[data-language]');
        const address = language && document.querySelector('[name="address"]')?.value.trim();

        if (address) {
            const url = new URL(language.href);
            url.searchParams.set('user', address);
            language.href = url;
        }
    });
})();
