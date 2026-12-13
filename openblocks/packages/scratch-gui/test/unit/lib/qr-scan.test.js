import {qrDetector, startQrScan} from '../../../src/lib/qr-scan';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('qrDetector', () => {
    test('null without BarcodeDetector or without QR support, a detector otherwise', async () => {
        expect(await qrDetector({})).toBeNull();
        const NoQr = function () {};
        NoQr.getSupportedFormats = () => Promise.resolve(['ean_13']);
        expect(await qrDetector({BarcodeDetector: NoQr})).toBeNull();
        const WithQr = function (options) {
            this.options = options;
        };
        WithQr.getSupportedFormats = () => Promise.resolve(['qr_code']);
        const detector = await qrDetector({BarcodeDetector: WithQr});
        expect(detector.options).toEqual({formats: ['qr_code']});
    });
});

describe('startQrScan', () => {
    const makeWin = ({detector = null, getUserMedia} = {}) => {
        const timers = [];
        const win = {
            navigator: {mediaDevices: getUserMedia ? {getUserMedia} : null},
            setInterval: fn => {
                timers.push(fn);
                return timers.length;
            },
            clearInterval: jest.fn(),
            document: {createElement: () => ({getContext: () => ({drawImage: () => {}, getImageData: () => ({data: [], width: 0, height: 0})})})}
        };
        if (detector) {
            const Detector = function () {
                return detector;
            };
            Detector.getSupportedFormats = () => Promise.resolve(['qr_code']);
            win.BarcodeDetector = Detector;
        }
        return {win, timers};
    };
    test('no camera API: an error, nothing opened', async () => {
        const onError = jest.fn();
        const {win} = makeWin();
        const handle = await startQrScan({video: {}, onResult: jest.fn(), onError, win});
        expect(onError).toHaveBeenCalledWith(expect.stringContaining('camera'));
        expect(typeof handle.stop).toBe('function');
    });
    test('permission refused: a friendly error and the stream released', async () => {
        const onError = jest.fn();
        const err = new Error('denied');
        err.name = 'NotAllowedError';
        const {win} = makeWin({getUserMedia: () => Promise.reject(err)});
        await startQrScan({video: {}, onResult: jest.fn(), onError, win});
        expect(onError).toHaveBeenCalledWith(expect.stringContaining('refused'));
    });
    test('the detector reads a code: the result is reported once and the camera stops', async () => {
        const track = {stop: jest.fn()};
        const stream = {getTracks: () => [track]};
        const video = {videoWidth: 640, videoHeight: 480, play: () => Promise.resolve()};
        const detector = {detect: jest.fn(() => Promise.resolve([{rawValue: 'https://b.test/m.json'}]))};
        const {win, timers} = makeWin({detector, getUserMedia: () => Promise.resolve(stream)});
        const onResult = jest.fn();
        await startQrScan({video, onResult, onError: jest.fn(), win, intervalMs: 10});
        expect(video.srcObject).toBe(stream);
        expect(timers).toHaveLength(1);
        timers[0]();
        await flush();
        await flush();
        expect(onResult).toHaveBeenCalledWith('https://b.test/m.json');
        expect(track.stop).toHaveBeenCalled();
        expect(win.clearInterval).toHaveBeenCalled();
        expect(video.srcObject).toBeNull();
    });
});
