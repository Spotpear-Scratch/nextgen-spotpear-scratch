/**
 * OpenBlock / SpotPear: what the About box shows (docs/design-repo-migration.md decision 12, the mock-up approved on
 * 2026-12-13): the editor's version, the board software it carries, the links (the source, which the AGPL asks the
 * site to offer, the release notes, the guide, issues). The Settings menu opens it through `openAbout()`.
 */
import spotpearVersion from './spotpear-version.json'; // the default export: webpack warns on a named JSON import

const REPO = 'https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch';
const OPEN_EVENT = 'spotpear-open-about';

/** The editor's version (`spotpear-version.json`; the release workflow checks the tag against it). */
export const SPOTPEAR_BLOCKS_VERSION = spotpearVersion.version;

/**
 * The About box's links for a version.
 * @param {string} forVersion - the editor version
 * @returns {{source: string, releaseNotes: string, guide: string, issues: string}} the URLs
 */
export const aboutLinks = forVersion => ({
    source: REPO,
    releaseNotes: `${REPO}/releases/tag/v${forVersion}`,
    guide: 'https://github.com/Spotpear-Scratch/spotpear-scratch.github.io/wiki',
    issues: `${REPO}/issues/new/choose`
});

/**
 * The firmware each registered board carries in this editor.
 * @param {?object} vm - the VM (its board registry)
 * @returns {Array<{name: string, version: string, apiVersion: ?string}>} one entry per board with firmware
 */
export const boardSoftware = vm => {
    const boards = vm && vm.runtime && vm.runtime.boards ? vm.runtime.boards.list() : [];
    return boards
        .filter(board => board.manifest && board.manifest.firmware && board.manifest.firmware.version)
        .map(board => ({
            name: board.manifest.name,
            version: board.manifest.firmware.version,
            apiVersion: board.manifest.firmware.apiVersion || null
        }));
};

/** Ask the About box (mounted once in the menu bar) to open. */
export const openAbout = () => window.dispatchEvent(new CustomEvent(OPEN_EVENT));

/**
 * Listen for `openAbout()`.
 * @param {Function} handler - called on each request
 * @returns {Function} removes the listener
 */
export const onOpenAbout = handler => {
    window.addEventListener(OPEN_EVENT, handler);
    return () => window.removeEventListener(OPEN_EVENT, handler);
};
