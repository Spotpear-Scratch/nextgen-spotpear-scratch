/**
 * OpenBlock / SpotPear: scan a QR code with the camera (design-packs-and-capabilities.md "Boards from a URL"
 * decision 3). The browser's BarcodeDetector decodes when it knows QR codes; otherwise jsQR (loaded on demand)
 * reads the video frames. `startQrScan` returns a handle whose `stop()` releases the camera.
 */

/**
 * @param {object} [win] - the window (tests pass a fake)
 * @returns {Promise<?object>} a BarcodeDetector for QR codes, null when the browser has none
 */
const qrDetector = (win = window) => {
    const Detector = win.BarcodeDetector;
    if (typeof Detector !== 'function') return Promise.resolve(null);
    const supported = typeof Detector.getSupportedFormats === 'function' ?
        Detector.getSupportedFormats() : Promise.resolve(['qr_code']);
    return supported
        .then(formats => (formats.includes('qr_code') ? new Detector({formats: ['qr_code']}) : null))
        .catch(() => null);
};

/**
 * @param {object} [win] - the window
 * @returns {Promise<Function>} `imageData => text | null` backed by jsQR
 */
const jsQrDecoder = () => import('jsqr').then(mod => {
    const jsQR = mod.default || mod;
    return image => {
        const code = jsQR(image.data, image.width, image.height, {inversionAttempts: 'dontInvert'});
        return code && code.data ? code.data : null;
    };
});

/**
 * Open the camera and decode frames until a QR code is read or `stop()` is called.
 * @param {object} options - `video` (a <video> element), `onResult(text)`, `onError(message)`,
 * optional `win` and `intervalMs` (tests)
 * @returns {Promise<{stop: Function}>} the scan handle
 */
const startQrScan = options => {
    const {video, onResult, onError} = options;
    const win = options.win || window;
    const intervalMs = options.intervalMs || 250;
    const media = win.navigator && win.navigator.mediaDevices;
    if (!media || typeof media.getUserMedia !== 'function') {
        onError('This browser cannot use a camera here (no getUserMedia).');
        return Promise.resolve({stop: () => {}});
    }
    let stream = null;
    let timer = null;
    let stopped = false;
    const stop = () => {
        stopped = true;
        if (timer) win.clearInterval(timer);
        timer = null;
        if (stream) stream.getTracks().forEach(track => track.stop());
        stream = null;
        if (video) video.srcObject = null;
    };
    return media.getUserMedia({video: {facingMode: 'environment'}, audio: false})
        .then(cameraStream => {
            if (stopped) {
                cameraStream.getTracks().forEach(track => track.stop());
                return {stop};
            }
            stream = cameraStream;
            video.srcObject = stream;
            const playing = video.play ? video.play() : Promise.resolve();
            return Promise.resolve(playing)
                .catch(() => null)
                .then(() => qrDetector(win))
                .then(detector => {
                    const canvas = win.document.createElement('canvas');
                    const decodeWithJsQr = detector ? null : jsQrDecoder();
                    const frame = () => {
                        if (stopped || !video.videoWidth) return Promise.resolve(null);
                        if (detector) {
                            return detector.detect(video).then(codes => (codes.length ? codes[0].rawValue : null));
                        }
                        canvas.width = video.videoWidth;
                        canvas.height = video.videoHeight;
                        const context = canvas.getContext('2d');
                        context.drawImage(video, 0, 0);
                        const image = context.getImageData(0, 0, canvas.width, canvas.height);
                        return decodeWithJsQr.then(decode => decode(image));
                    };
                    let busy = false;
                    timer = win.setInterval(() => {
                        if (busy || stopped) return;
                        busy = true;
                        frame()
                            .then(text => {
                                busy = false;
                                if (text && !stopped) {
                                    stop();
                                    onResult(text);
                                }
                            })
                            .catch(err => {
                                busy = false;
                                stop();
                                onError(`Scanning failed: ${err.message || err}`);
                            });
                    }, intervalMs);
                    return {stop};
                });
        })
        .catch(err => {
            stop();
            const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
            onError(denied ? 'Camera access was refused; type the URL instead.' :
                `No camera could be opened (${(err && err.message) || err}); type the URL instead.`);
            return {stop};
        });
};

export {jsQrDecoder, qrDetector, startQrScan};
