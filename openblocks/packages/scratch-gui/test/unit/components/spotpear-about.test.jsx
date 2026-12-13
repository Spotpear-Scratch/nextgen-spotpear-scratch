import React from 'react';
import {render, screen, act} from '@testing-library/react';
import {IntlProvider} from 'react-intl';
import {Provider} from 'react-redux';
import configureStore from 'redux-mock-store';
import {aboutLinks, boardSoftware, openAbout} from '../../../src/lib/spotpear-about';
import SpotpearAbout from '../../../src/components/spotpear-about/spotpear-about.jsx';

const fakeVm = boards => ({runtime: {boards: {list: () => boards}}});
const board = (name, version, apiVersion) => ({manifest: {name, firmware: {version, apiVersion}}});

describe('the About box (docs/design-repo-migration.md decision 12)', () => {
    test('links: the source (the AGPL offer), the release notes of this version, the guide, issues', () => {
        expect(aboutLinks('2.0.0')).toEqual({
            source: 'https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch',
            releaseNotes: 'https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/releases/tag/v2.0.0',
            guide: 'https://github.com/Spotpear-Scratch/spotpear-scratch.github.io/wiki',
            issues: 'https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/issues/new/choose'
        });
    });

    test('the board software comes from the registered boards; boards without firmware are left out', () => {
        const vm = fakeVm([board('SpotPear C3-1.44', '0510ba1bcb', '1.9.0'), {manifest: {name: 'No firmware'}}]);
        expect(boardSoftware(vm)).toEqual([{name: 'SpotPear C3-1.44', version: '0510ba1bcb', apiVersion: '1.9.0'}]);
        expect(boardSoftware(null)).toEqual([]);
    });

    test('opens on the event, shows the version, the boards, the links and both "not affiliated" lines', () => {
        const store = configureStore()({locales: {isRtl: false}});
        render(
            <Provider store={store}>
                <IntlProvider locale="en">
                    <SpotpearAbout vm={fakeVm([board('SpotPear S3-1.28 LCD BOX', '93cabc4b66', '1.9.0')])} />
                </IntlProvider>
            </Provider>
        );
        expect(screen.queryByText(/Version 2\.0\.0/)).toBeNull();
        act(() => openAbout());
        expect(screen.getByText(/Version 2\.0\.0/)).toBeTruthy();
        expect(screen.getByText(/SpotPear S3-1\.28 LCD BOX/).textContent).toContain('93cabc4b66');
        expect(screen.getByRole('link', {name: /Source code/}).getAttribute('href'))
            .toBe('https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch');
        expect(screen.getByText(/Not affiliated with the Scratch Foundation or with Spotpear/)).toBeTruthy();
    });
});
