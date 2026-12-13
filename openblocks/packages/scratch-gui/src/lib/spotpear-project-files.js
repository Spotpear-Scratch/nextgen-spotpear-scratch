/**
 * OpenBlock / SpotPear: project files of the 2025 editor. The OpenBlock-based site that served
 * spotpear-scratch.github.io until SpotPear Blocks saved its projects as `.ob`: the same zip with
 * `project.json` as an `.sb3` (docs/design-repo-migration.md, TODO 89), so the VM loads them unchanged and only
 * the file picker and the project title need to know the extension.
 */

/** The file types "Load from your computer" offers: Scratch's three plus the 2025 editor's `.ob`. */
export const PROJECT_FILE_ACCEPT = '.sb,.sb2,.sb3,.ob';

/**
 * The project title of a 2025 `.ob` file name, as Scratch takes it from an `.sb3` name.
 * @param {string} filename - the picked file's name
 * @returns {string} the name without `.ob`, at most 100 characters; '' for any other name
 */
export const titleFromLegacyFilename = filename => {
    const matches = filename && filename.match(/^(.*)\.ob$/);
    return matches ? matches[1].substring(0, 100) : '';
};
