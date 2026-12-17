/**
 * OpenBlock / SpotPear: runs `native-build.worker.js` (a MakeCode extension's C++ into native modules) in a Web
 * Worker, or on the page's thread in a browser without workers. Loaded only when an import has C++.
 */
/* global __webpack_public_path__ */

/**
 * Build the native modules.
 * @param {object} options - what to build, and with what
 * @param {Uint8Array} options.wasm - clang.wasm's bytes, handed over to the worker
 * @param {Uint8Array} options.headers - the header bundle (.tar.gz)
 * @param {object} options.firmware - the firmware's `FirmwareInfo`
 * @param {Array<{module: string, cpp: object}>} options.jobs - one per native module
 * @param {function(object): void} options.onProgress - called with `{module, index}` before each module
 * @returns {Promise<Array<object>>} one result per job (see native-build.worker.js)
 */
const runNativeBuild = ({wasm, headers, firmware, jobs, onProgress}) => {
    if (typeof Worker === 'undefined') {
        return import(/* webpackChunkName: "native-build" */ '@spotpear/native-build')
            .then(async ({buildNativeModule, createWasiClang}) => {
                const clang = createWasiClang({
                    wasm: () => Promise.resolve(wasm),
                    headers: () => Promise.resolve(headers)
                });
                const results = [];
                for (let index = 0; index < jobs.length; index++) {
                    if (onProgress) onProgress({module: jobs[index].module, index});
                    try {
                        const built = await buildNativeModule(Object.assign({firmware, clang}, jobs[index]));
                        results.push({
                            module: jobs[index].module,
                            mpy: built.mpy,
                            functions: built.functions.map(fn => fn.python),
                            warnings: built.warnings,
                            ...(built.tableEntries ? {tableEntries: built.tableEntries} : {})
                        });
                    } catch (error) {
                        results.push({module: jobs[index].module,
                            error: {name: error.name, message: error.message, log: error.log || ''}});
                    }
                }
                return results;
            });
    }
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./native-build.worker.js', import.meta.url));
        worker.onmessage = event => {
            if (event.data.progress) {
                if (onProgress) onProgress(event.data.progress);
                return;
            }
            worker.terminate();
            resolve(event.data.results);
        };
        worker.onerror = event => {
            worker.terminate();
            reject(new Error(`The C++ build stopped: ${event.message || 'the worker failed'}`));
        };
        // eslint-disable-next-line camelcase
        const publicPath = new URL(__webpack_public_path__ || './', document.baseURI).href;
        worker.postMessage({wasm, headers, firmware, jobs, publicPath}, [wasm.buffer]);
    });
};

export {runNativeBuild};
