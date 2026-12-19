import React from 'react';
import {render} from '@testing-library/react';
import {IntlProvider} from 'react-intl';

import {PackLibrary} from '../../../src/containers/pack-library.jsx';
import modalsReducer, {
    closeExtensionLibrary, modalsInitialState, openExtensionLibrary
} from '../../../src/reducers/modals';

jest.mock('../../../src/lib/packs/catalogue', () => ({buildPackCatalogue: () => [], selectedBoard: () => null}));
jest.mock('../../../src/lib/boards/catalogue', () => ({buildDeviceCatalogue: () => []}));
// The library's own cards and frame are not what is tested here: only the add-pack dialog it is given.
jest.mock('../../../src/components/pack-library/pack-library.jsx', () => {
    const PropTypes = require('prop-types');
    const Library = ({addPackModal}) => <div data-testid="library">{addPackModal}</div>;
    Library.propTypes = {addPackModal: PropTypes.node};
    return Library;
});

const REPO = 'https://github.com/siyeenove/pxt_pybit';

const renderLibrary = importUrl => render(
    <IntlProvider locale="en">
        <PackLibrary
            importUrl={importUrl}
            vm={Object.create(require('@scratch/scratch-vm').prototype)}
            onRequestClose={jest.fn()}
            onSetDeviceData={jest.fn()}
        />
    </IntlProvider>
);

describe('the pack library opened to import a MakeCode extension', () => {
    test('the extension library action carries the address while the library is open', () => {
        let state = modalsReducer(modalsInitialState, openExtensionLibrary(REPO));
        expect(state.extensionLibrary).toBe(true);
        expect(state.extensionLibraryImport).toBe(REPO);
        state = modalsReducer(state, closeExtensionLibrary());
        expect(state.extensionLibraryImport).toBeNull();
        // Nothing set is left behind: every other modal state is false or null, so no modal counts as shown.
        expect(Object.values(state).some(Boolean)).toBe(false);
        expect(modalsReducer(modalsInitialState, openExtensionLibrary()).extensionLibraryImport).toBeNull();
    });

    test('the add-pack dialog is open with the address, as a MakeCode import', () => {
        const {container, getByText} = renderLibrary(REPO);
        expect(container.querySelector('#addPackUrl').value).toBe(REPO);
        expect(getByText('Import from MakeCode')).toBeTruthy();
    });

    test('without an address the library opens as before', () => {
        const {container} = renderLibrary(null);
        expect(container.querySelector('#addPackUrl')).toBeNull();
    });
});
