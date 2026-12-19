/**
 * OpenBlock / SpotPear: the parts listing (docs/design-parts-catalogue.md): every sensor, display, actuator, kit
 * and expansion board found in other ecosystems, with what it takes to use it on our boards. It is loaded the
 * first time the parts library or a part's details need it, as a chunk of its own: the editor does not carry it.
 *
 * The file is `parts/listing.json` of `@spotpear/boards`. The import below names it by the alias
 * `spotpear-parts-listing`: webpack.config.js points the alias at that file, or at `listing-empty.json` in a
 * checkout that does not have it (the library then offers the bundled and added parts only); Jest points it at
 * test/fixtures/parts-listing.json (package.json, `moduleNameMapper`).
 */
import log from '../log.js';

/** The version of the listing's format this editor reads (`listing` in the file). */
const LISTING_FORMAT = 1;

const importListing = () =>
    // eslint-disable-next-line import-x/no-unresolved -- an alias: webpack.config.js, Jest's moduleNameMapper
    import(/* webpackChunkName: "parts-listing" */ 'spotpear-parts-listing');

/**
 * The listing in a module as `import()` gives it, if it is one this editor reads.
 * @param {*} loaded - the module (a JSON module has the data as `default`), or the data itself
 * @returns {?object} the listing, null when there is none or its format is another
 */
const readListing = loaded => {
    const data = loaded && loaded.default && !loaded.listing ? loaded.default : loaded;
    if (!data || typeof data !== 'object') return null;
    if (data.listing !== LISTING_FORMAT || !Array.isArray(data.entries)) {
        if (data.listing || data.entries) {
            log.warn(`readListing: a parts listing of format ${data.listing} is not read (this editor reads ` +
                `format ${LISTING_FORMAT})`);
        }
        return null;
    }
    return data;
};

let loading = null;

/**
 * The parts listing, loaded once. A browser test can put a listing in `window.__spotpearPartsListing` before the
 * page loads (development builds only).
 * @param {Function} [load] - what loads the module; the bundled chunk by default
 * @returns {Promise<?object>} the listing; null when there is none or it cannot be loaded (the library goes on
 *   with the parts it has)
 */
const loadListing = (load = importListing) => {
    if (!loading) {
        const injected = process.env.NODE_ENV !== 'production' && typeof window !== 'undefined' ?
            window.__spotpearPartsListing : null;
        loading = (injected ? Promise.resolve(injected) : load())
            .then(readListing)
            .catch(error => {
                log.warn('loadListing: the parts listing could not be loaded', error);
                loading = null;
                return null;
            });
    }
    return loading;
};

/** Forgets the loaded listing (for tests). */
const resetListing = () => {
    loading = null;
};

export {LISTING_FORMAT, loadListing, readListing, resetListing};
