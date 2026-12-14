/**
 * OpenBlock / SpotPear: what the editor shows around the tabs in upload mode.
 *
 * Upload mode replaces the stage with the hardware panel (code editor and console). Since sprites run on the
 * boards, their costumes must be editable there too: the Costumes tab stays available, and while it is active
 * the stage and sprite pane take the hardware panel's place so the paint editor has its usual preview and
 * sprite list; the Code tab brings the hardware panel back. The Sounds tab works the same way since the boards
 * play project sounds (decision 18 of docs/design-engines-and-packs.md).
 *
 * The Wiring tab has its own catalogue, properties and problems panes, so it takes the whole width in both
 * program modes: neither the stage nor the hardware panel shows beside it (docs/design-wiring.md).
 */
import {COSTUMES_TAB_INDEX, SOUNDS_TAB_INDEX, WIRING_TAB_INDEX} from '../reducers/editor-tab';

/**
 * @param {{isRealtimeMode: boolean, activeTabIndex: number}} state - program mode and the active tab.
 * @returns {{costumesTab: boolean, soundsTab: boolean, stage: boolean, hardware: boolean}} which parts show.
 */
const uploadLayout = ({isRealtimeMode, activeTabIndex}) => {
    const upload = isRealtimeMode === false;
    const assets = activeTabIndex === COSTUMES_TAB_INDEX || activeTabIndex === SOUNDS_TAB_INDEX;
    const wiring = activeTabIndex === WIRING_TAB_INDEX;
    return {
        costumesTab: true,
        soundsTab: true,
        stage: !wiring && (!upload || assets),
        hardware: upload && !assets && !wiring
    };
};

export {uploadLayout};
