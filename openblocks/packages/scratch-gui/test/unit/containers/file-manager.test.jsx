/* eslint-env jest */
import React from 'react';
import {act, fireEvent, screen, waitFor} from '@testing-library/react';
import '@testing-library/jest-dom';
import VM from '@scratch/scratch-vm';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import {FileManagerModal} from '../../../src/containers/file-manager.jsx';

// The modal chrome, the CodeMirror viewer, the browser-only converters and the dev hooks are not under test.
jest.mock('../../../src/containers/modal.jsx', () => {
    const MockModal = ({children, contentLabel}) => (
        <div data-testid="modal">
            <h1>{contentLabel}</h1>
            {children}
        </div>
    );
    return MockModal;
});
jest.mock('../../../src/containers/code-editor.jsx', () => {
    const MockCodeEditor = ({value}) => <pre data-testid="code">{value}</pre>;
    return MockCodeEditor;
});
jest.mock('../../../src/lib/device-link-test-hooks', () => () => {});
jest.mock('../../../src/lib/asset-convert', () => ({
    listProjectAssets: jest.fn(() => [
        {id: 't:costume:0', kind: 'image', name: 'costume1', targetName: 'Sprite1'},
        {id: 't:sound:0', kind: 'sound', name: 'Meow', targetName: 'Sprite1'}
    ]),
    convertProjectAsset: jest.fn(() => Promise.resolve({
        entry: {name: 'costume1', kind: 'image', format: 'rgb565', width: 128, height: 96},
        bytes: new Uint8Array([1, 2, 3]),
        previewUrl: 'data:image/png;base64,AAAA',
        width: 128,
        height: 96
    }))
}));

const ROOT = [
    {name: 'main.py', size: 9, isDir: false},
    {name: 'lib', size: 0, isDir: true}
];

/**
 * A VM whose device peripheral answers the file and asset operations from memory.
 * @returns {{vm: VM, peripheral: object}} the VM and the mocked peripheral.
 */
const createVm = () => {
    const vm = new VM();
    const peripheral = {
        fsList: jest.fn(path => Promise.resolve(path === '/' ? ROOT : [{name: 'util.py', size: 6, isDir: false}])),
        fsStatvfs: jest.fn(() => Promise.resolve({total: 2 * 1024 * 1024, free: 1024 * 1024})),
        fsRead: jest.fn(() => Promise.resolve({path: '/main.py', bytes: 9, data: btoa('print(1)')})),
        fsWrite: jest.fn(() => Promise.resolve({path: '/x', bytes: 5})),
        fsRemove: jest.fn(() => Promise.resolve(null)),
        fsMkdir: jest.fn(() => Promise.resolve(null)),
        fsRename: jest.fn(() => Promise.resolve(null)),
        readMainPy: jest.fn(() => Promise.resolve({path: '/main.py', text: 'print("hi")'})),
        factoryReset: jest.fn(() => Promise.resolve({program: true, assets: 1})),
        assetList: jest.fn(() => Promise.resolve({
            root: '/assets',
            assets: [{
                name: 'cat',
                kind: 'image',
                file: 'cat.bin',
                format: 'rgb565',
                width: 64,
                height: 64,
                bytes: 8204,
                md5: 'a'
            }]
        })),
        assetPut: jest.fn(entry => Promise.resolve(Object.assign({file: 'costume1.bin', bytes: 3, md5: 'b'}, entry))),
        assetRemove: jest.fn(() => Promise.resolve(null))
    };
    vm.runtime.peripheralExtensions.spotpear = peripheral;
    return {vm, peripheral};
};

const renderModal = (overrides = {}) => {
    const {vm, peripheral} = createVm();
    const props = Object.assign({
        vm,
        deviceId: 'spotpear',
        peripheralName: 'Spotpear C3',
        onClose: jest.fn(),
        onShowError: jest.fn(),
        onShowSuccess: jest.fn()
    }, overrides);
    const result = renderWithIntl(<FileManagerModal {...props} />);
    return Object.assign(result, {vm, peripheral, props});
};

const openAssetsTab = async () => {
    fireEvent.click(screen.getByRole('tab', {name: 'Assets'}));
    await screen.findByTestId('file-manager-assets');
};

describe('FileManagerModal', () => {
    beforeAll(() => {
        // jsdom has no createObjectURL; downloads only need it to exist.
        URL.createObjectURL = jest.fn(() => 'blob:x');
        URL.revokeObjectURL = jest.fn();
    });

    test('lists the root with folders first and shows the free space', async () => {
        const {peripheral} = renderModal();
        expect(screen.getByText(/Files on device/)).toHaveTextContent('Spotpear C3');
        await screen.findByTestId('file-manager-list');
        expect(peripheral.fsList).toHaveBeenCalledWith('/');
        expect(peripheral.fsStatvfs).toHaveBeenCalledWith('/');
        const rows = screen.getAllByRole('row').slice(1);
        expect(rows[0]).toHaveTextContent('lib');
        expect(rows[1]).toHaveTextContent('main.py');
        expect(rows[1]).toHaveTextContent('9 B');
        expect(screen.getByTestId('file-manager-space')).toHaveTextContent('1.00 MB free of 2.00 MB');
    });

    test('opens a folder and walks back through the breadcrumbs', async () => {
        const {peripheral} = renderModal();
        await screen.findByTestId('file-manager-list');
        fireEvent.click(screen.getByRole('button', {name: 'lib'}));
        await screen.findByText('util.py');
        expect(peripheral.fsList).toHaveBeenLastCalledWith('/lib');
        expect(screen.getByTestId('file-manager-breadcrumbs')).toHaveTextContent('lib');
        fireEvent.click(screen.getByTestId('file-manager-breadcrumbs').querySelector('button'));
        await screen.findByText('main.py');
        expect(peripheral.fsList).toHaveBeenLastCalledWith('/');
    });

    test('uploads a chosen file into the current folder and refreshes', async () => {
        const {peripheral, props} = renderModal();
        await screen.findByTestId('file-manager-list');
        const file = new File(['hello'], 'hello.txt', {type: 'text/plain'});
        act(() => {
            fireEvent.change(screen.getByTestId('file-manager-upload-input'), {target: {files: [file]}});
        });
        await waitFor(() => expect(peripheral.fsWrite).toHaveBeenCalledWith('/hello.txt', btoa('hello')));
        await waitFor(() => expect(props.onShowSuccess).toHaveBeenCalled());
        await waitFor(() => expect(peripheral.fsList).toHaveBeenCalledTimes(2));
    });

    test('downloads a file', async () => {
        const {peripheral} = renderModal();
        await screen.findByTestId('file-manager-list');
        fireEvent.click(screen.getAllByRole('button', {name: 'Download'})[0]);
        await waitFor(() => expect(peripheral.fsRead).toHaveBeenCalledWith('/main.py'));
        await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    });

    test('deletes after confirmation, and cancel does nothing', async () => {
        const {peripheral} = renderModal();
        await screen.findByTestId('file-manager-list');
        fireEvent.click(screen.getAllByRole('button', {name: 'Delete'})[1]);
        expect(screen.getByTestId('file-manager-confirm')).toHaveTextContent('Delete main.py from the board?');
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByTestId('file-manager-confirm')).toBeNull();
        expect(peripheral.fsRemove).not.toHaveBeenCalled();

        fireEvent.click(screen.getAllByRole('button', {name: 'Delete'})[1]);
        fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
        await waitFor(() => expect(peripheral.fsRemove).toHaveBeenCalledWith('/main.py'));
    });

    test('renames through the prompt and rejects bad names', async () => {
        const {peripheral, props} = renderModal();
        await screen.findByTestId('file-manager-list');
        fireEvent.click(screen.getAllByRole('button', {name: 'Rename'})[1]);
        const input = screen.getByTestId('file-manager-prompt').querySelector('input');
        expect(input.value).toBe('main.py');
        fireEvent.change(input, {target: {value: 'a/b'}});
        fireEvent.click(screen.getByRole('button', {name: 'OK'}));
        await screen.findByTestId('file-manager-error');
        expect(props.onShowError).toHaveBeenCalled();
        expect(peripheral.fsRename).not.toHaveBeenCalled();

        fireEvent.change(input, {target: {value: 'old.py'}});
        fireEvent.click(screen.getByRole('button', {name: 'OK'}));
        await waitFor(() => expect(peripheral.fsRename).toHaveBeenCalledWith('/main.py', '/old.py'));
    });

    test('creates a folder', async () => {
        const {peripheral} = renderModal();
        await screen.findByTestId('file-manager-list');
        fireEvent.click(screen.getByRole('button', {name: 'New folder'}));
        const input = screen.getByTestId('file-manager-prompt').querySelector('input');
        fireEvent.change(input, {target: {value: 'data'}});
        fireEvent.submit(screen.getByTestId('file-manager-prompt'));
        await waitFor(() => expect(peripheral.fsMkdir).toHaveBeenCalledWith('/data'));
    });

    test('shows main.py read-only and closes the viewer', async () => {
        const {peripheral} = renderModal();
        await screen.findByTestId('file-manager-list');
        fireEvent.click(screen.getByRole('button', {name: 'View main.py'}));
        await screen.findByTestId('file-manager-main-py');
        expect(peripheral.readMainPy).toHaveBeenCalled();
        expect(screen.getByTestId('code')).toHaveTextContent('print("hi")');
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(screen.queryByTestId('file-manager-main-py')).toBeNull();
        expect(screen.getByTestId('file-manager-list')).toBeInTheDocument();
    });

    test('factory reset needs confirmation and reloads the root', async () => {
        const {peripheral, props} = renderModal();
        await screen.findByTestId('file-manager-list');
        fireEvent.click(screen.getByRole('button', {name: 'Factory reset'}));
        expect(screen.getByTestId('file-manager-confirm')).toHaveTextContent('Factory reset deletes main.py');
        fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
        await waitFor(() => expect(peripheral.factoryReset).toHaveBeenCalled());
        await waitFor(() => expect(props.onShowSuccess).toHaveBeenCalled());
        await waitFor(() => expect(peripheral.fsList).toHaveBeenCalledTimes(2));
        expect(peripheral.fsList).toHaveBeenLastCalledWith('/');
    });

    test('a failing operation shows the board error and raises the alert', async () => {
        const {props, peripheral} = renderModal();
        await screen.findByTestId('file-manager-list');
        peripheral.fsMkdir = jest.fn(() => Promise.reject(new Error('OSError: [Errno 17] EEXIST')));
        fireEvent.click(screen.getByRole('button', {name: 'New folder'}));
        fireEvent.change(screen.getByTestId('file-manager-prompt').querySelector('input'), {target: {value: 'lib'}});
        fireEvent.click(screen.getByRole('button', {name: 'OK'}));
        await screen.findByTestId('file-manager-error');
        expect(screen.getByTestId('file-manager-error')).toHaveTextContent('EEXIST');
        expect(props.onShowError).toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', {name: 'Dismiss'}));
        expect(screen.queryByTestId('file-manager-error')).toBeNull();
    });

    test('without a connected board every call fails with a readable error', async () => {
        const {props} = renderModal({deviceId: null});
        await screen.findByTestId('file-manager-error');
        expect(screen.getByTestId('file-manager-error')).toHaveTextContent('The board is not connected');
        expect(props.onShowError).toHaveBeenCalled();
    });

    test('shows write progress reported by the VM', async () => {
        const {vm} = renderModal();
        await screen.findByTestId('file-manager-list');
        act(() => {
            vm.emit('PERIPHERAL_FS_PROGRESS', {op: 'write', path: '/x.bin', done: 4096, total: 8192});
        });
        expect(screen.getByTestId('file-manager-progress')).toHaveTextContent('Writing /x.bin: 4.0 KB of 8.0 KB');
    });

    test('assets tab lists the store, removes an asset and adds one from the project', async () => {
        const {peripheral, props} = renderModal();
        await screen.findByTestId('file-manager-list');
        await openAssetsTab();
        expect(peripheral.assetList).toHaveBeenCalled();
        expect(peripheral.fsStatvfs).toHaveBeenLastCalledWith('/assets');
        expect(screen.getByTestId('file-manager-assets')).toHaveTextContent('cat');
        expect(screen.getByTestId('file-manager-assets')).toHaveTextContent('64 × 64 rgb565');
        expect(screen.getByTestId('file-manager-assets')).toHaveTextContent('8.0 KB');

        fireEvent.click(screen.getByRole('button', {name: 'Remove'}));
        expect(screen.getByTestId('file-manager-confirm')).toHaveTextContent('Remove the asset cat from the board?');
        fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
        await waitFor(() => expect(peripheral.assetRemove).toHaveBeenCalledWith('cat'));
        await waitFor(() => expect(peripheral.assetList).toHaveBeenCalledTimes(2));

        fireEvent.click(screen.getByRole('button', {name: 'Add from project'}));
        const picker = await screen.findByTestId('file-manager-picker');
        expect(picker).toHaveTextContent('costume1');
        expect(picker).toHaveTextContent('Meow');
        fireEvent.click(screen.getByRole('button', {name: /costume1/}));
        await screen.findByText('128 × 96 pixels, RGB565, 3 B');
        expect(screen.getByRole('img', {name: 'costume1'})).toHaveAttribute('src', 'data:image/png;base64,AAAA');
        fireEvent.click(screen.getByRole('button', {name: 'Add to board'}));
        await waitFor(() => expect(peripheral.assetPut).toHaveBeenCalledWith(
            {name: 'costume1', kind: 'image', format: 'rgb565', width: 128, height: 96},
            btoa(String.fromCharCode(1, 2, 3))
        ));
        await waitFor(() => expect(props.onShowSuccess).toHaveBeenCalled());
        await waitFor(() => expect(screen.queryByTestId('file-manager-picker')).toBeNull());
        await waitFor(() => expect(peripheral.assetList).toHaveBeenCalledTimes(3));
    });
});
