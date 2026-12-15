import {uploadLayout} from '../../../src/lib/spotpear-upload-layout';
import {
    BLOCKS_TAB_INDEX,
    COSTUMES_TAB_INDEX,
    SOUNDS_TAB_INDEX,
    WIRING_TAB_INDEX
} from '../../../src/reducers/editor-tab';

describe('uploadLayout', () => {
    test('realtime mode: everything as stock Scratch, no hardware panel', () => {
        for (const activeTabIndex of [BLOCKS_TAB_INDEX, COSTUMES_TAB_INDEX, SOUNDS_TAB_INDEX]) {
            expect(uploadLayout({isRealtimeMode: true, activeTabIndex}))
                .toEqual({costumesTab: true, soundsTab: true, stage: true, hardware: false});
        }
    });
    test('upload mode, Code tab: hardware panel instead of the stage, Costumes and Sounds offered', () => {
        expect(uploadLayout({isRealtimeMode: false, activeTabIndex: BLOCKS_TAB_INDEX}))
            .toEqual({costumesTab: true, soundsTab: true, stage: false, hardware: true});
    });
    test('upload mode, Costumes or Sounds tab: the stage and sprite pane come back, the hardware panel steps aside', () => {
        for (const activeTabIndex of [COSTUMES_TAB_INDEX, SOUNDS_TAB_INDEX]) {
            expect(uploadLayout({isRealtimeMode: false, activeTabIndex}))
                .toEqual({costumesTab: true, soundsTab: true, stage: true, hardware: false});
        }
    });
    test('Wiring tab: the whole width in both modes, neither stage nor hardware panel', () => {
        for (const isRealtimeMode of [true, false]) {
            expect(uploadLayout({isRealtimeMode, activeTabIndex: WIRING_TAB_INDEX}))
                .toEqual({costumesTab: true, soundsTab: true, stage: false, hardware: false});
        }
    });
});
