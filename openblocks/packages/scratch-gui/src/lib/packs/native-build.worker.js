/**
 * OpenBlock / SpotPear: builds a MakeCode extension's C++ into native modules (.mpy) off the page's thread
 * (`@spotpear/native-build`: clang.wasm, then the linker). Takes `{wasm, headers, firmware, jobs: [{module, cpp}]}`
 * and answers `{progress: {module, index}}` before each module, then `{results}`, one per job: `{module, mpy,
 * functions, warnings}` or `{module, error: {name, message, log}}`.
 *
 * The page also sends its `publicPath` (absolute): webpack resolves a worker's chunks against the worker's own
 * address, which sits in the chunks folder, so `@spotpear/native-build` is loaded only after that is set.
 */
/* global __webpack_public_path__: writable */

self.onmessage = async event => {
    const {wasm, headers, firmware, jobs, publicPath} = event.data;
    // eslint-disable-next-line camelcase
    __webpack_public_path__ = publicPath;
    const {buildNativeModule, createWasiClang} = await import(
        /* webpackChunkName: "native-build" */ '@spotpear/native-build');
    const clang = createWasiClang({wasm: () => Promise.resolve(wasm), headers: () => Promise.resolve(headers)});
    const results = [];
    for (let index = 0; index < jobs.length; index++) {
        const job = jobs[index];
        self.postMessage({progress: {module: job.module, index}});
        try {
            const built = await buildNativeModule({cpp: job.cpp, module: job.module, firmware, clang});
            results.push({
                module: job.module,
                mpy: built.mpy,
                functions: built.functions.map(fn => fn.python),
                warnings: built.warnings
            });
        } catch (error) {
            results.push({module: job.module, error: {name: error.name, message: error.message, log: error.log || ''}});
        }
    }
    self.postMessage({results});
};
