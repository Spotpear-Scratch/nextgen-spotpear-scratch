/**
 * OpenBlock / SpotPear: the ✓ / ? / ✗ badges on blocks and toolbox categories (TODO 40). Every device block is
 * defined with a leading `field_image` named `BADGE_FIELD` (see `withCapabilityFields` in @spotpear/boards); when
 * the VM emits a new capability report this module swaps the image of every live block (main workspace and
 * flyout) through the public field API and decorates the toolbox category labels with a badge and the
 * requirement glyphs. Blocks created later (drag from the flyout, project load, toolbox re-render) are patched
 * from the workspace's create events, so a block never shows a stale badge.
 */
import {BADGE_FIELD, BADGE_TEXT, badgeDataUrl, describeState, worstState} from '@spotpear/boards';
import {installPinPlan, pinPlanIssues} from './spotpear-pin-plan';
import '../css/spotpear-badges.raw.css';

const CATEGORY_BADGE_CLASS = 'spotpear-category-badge';

const OFFLINE_REASON = {kind: 'api', text: 'not verified: connect a board to check it'};

/**
 * The report as the badges show it while no board is connected (offline mode, docs/design-connect-flow.md):
 * nothing is verified, so every known block is "?" whatever the static check against the manifest said. One
 * thing is known without a board: a block the chosen version of the board cannot run (the micro:bit V1 has no
 * microphone) stays "✗", for the person said which version they have, and so does a block of another board (left
 * behind by a change of board) and a block whose C++ was not built (an imported MakeCode extension). The report
 * itself is left alone; it still feeds the upload gate and the pack library.
 * @param {?object} report - the last report
 * @returns {?object} a copy with those block states set to unknown, or the report when it knows no block
 */
const offlineReport = report => {
    if (!report || !report.blocks) return report;
    const blocks = {};
    Object.entries(report.blocks).forEach(([opcode, block]) => {
        if ((block.reasons || []).some(reason => ['variant', 'board', 'firmware'].includes(reason.kind))) {
            blocks[opcode] = block;
            return;
        }
        blocks[opcode] = Object.assign({}, block, {
            state: 'unknown',
            reasons: [OFFLINE_REASON].concat(block.reasons || [])
        });
    });
    return Object.assign({}, report, {blocks});
};

/**
 * The state of an opcode in a report.
 * @param {?object} report - the last report
 * @param {string} opcode - a block type
 * @returns {?string} the state, or null when the report does not know the block
 */
const stateOf = (report, opcode) => {
    const block = report && report.blocks && report.blocks[opcode];
    return block ? block.state : null;
};

/**
 * Set a block's badge from the report (a no-op for blocks without a badge field).
 * @param {object} block - a Blockly block
 * @param {?object} report - the last report
 * @returns {boolean} whether the block had a badge
 */
const updateBlockBadge = (block, report) => {
    const field = block.getField && block.getField(BADGE_FIELD);
    if (!field) return false;
    // A block the pin plan flags (a pin owned by another engine, an engine nobody enabled) cannot run either.
    const state = pinPlanIssues(block.id).length ? 'missing' : (stateOf(report, block.type) || 'unknown');
    const src = badgeDataUrl(state);
    if (field.getValue() !== src) field.setValue(src);
    return true;
};

/**
 * Update the badges of every block of a workspace.
 * @param {object} workspace - a Blockly workspace (main or flyout)
 * @param {?object} report - the last report
 * @returns {number} how many blocks carry a badge
 */
const updateWorkspaceBadges = (workspace, report) => {
    if (!workspace || typeof workspace.getAllBlocks !== 'function') return 0;
    let count = 0;
    workspace.getAllBlocks(false).forEach(block => {
        if (updateBlockBadge(block, report)) count++;
    });
    return count;
};

/**
 * The block types a toolbox category offers.
 * @param {object} item - a toolbox item (category)
 * @returns {Array<string>} block types
 */
const categoryBlockTypes = item => {
    const contents = typeof item.getContents === 'function' ? item.getContents() : null;
    if (!Array.isArray(contents)) return [];
    // XML-defined toolboxes carry `kind: 'BLOCK'`, JSON ones `'block'`.
    return contents
        .filter(entry => entry && typeof entry.kind === 'string' && entry.kind.toLowerCase() === 'block' && entry.type)
        .map(entry => entry.type);
};

/**
 * The summary of a category: the worst state of its known blocks, the counts and the requirement glyphs.
 * @param {?object} report - the last report
 * @param {Array<string>} types - the category's block types
 * @param {function(string): string} [say] - says a reason in the app's language
 * @returns {?{state: string, counts: object, requirements: Array<string>, reasons: Array<string>}} null when
 * the report knows none of the blocks (a stock Scratch category)
 */
const categorySummary = (report, types, say = text => text) => {
    const known = types
        .map(type => [type, report && report.blocks && report.blocks[type]])
        .filter(([, block]) => block);
    if (!known.length) return null;
    const counts = {ok: 0, unknown: 0, missing: 0};
    let state = 'ok';
    const requirements = [];
    const reasons = [];
    known.forEach(([type, block]) => {
        counts[block.state] = (counts[block.state] || 0) + 1;
        state = worstState(state, block.state);
        (block.requirements || []).forEach(feature => {
            if (!requirements.includes(feature)) requirements.push(feature);
        });
        if (block.state !== 'ok') {
            const first = block.reasons && block.reasons[0];
            const name = type.slice(type.lastIndexOf('_') + 1);
            const text = `${BADGE_TEXT[block.state]} ${name}${first ? `: ${say(first.text)}` : ''}`;
            if (!reasons.includes(text)) reasons.push(text);
        }
    });
    return {state, counts, requirements, reasons};
};

/**
 * The title (tooltip) of a category badge.
 * @param {object} summary - `categorySummary` result
 * @param {function(string): string} [say] - says a line in the app's language
 * @returns {string} text
 */
const categoryTitle = (summary, say = text => text) => {
    const {ok, unknown, missing} = summary.counts;
    const counts = `${ok} ok, ${unknown} unknown, ${missing} cannot run`;
    const lines = [`${BADGE_TEXT[summary.state]} ${say(`${describeState(summary.state)}: ${counts}`)}`];
    if (summary.requirements.length) lines.push(say(`Requires ${summary.requirements.join(', ')}`));
    return lines.concat(summary.reasons.slice(0, 6)).join('\n');
};

/**
 * Put (or update) the badge span of one category label.
 * @param {object} item - a toolbox item
 * @param {?object} report - the last report
 * @param {function(string): string} [say] - says the hover text in the app's language
 */
const decorateCategory = (item, report, say) => {
    const div = typeof item.getDiv === 'function' ? item.getDiv() : null;
    if (!div) return;
    // The badge sits on the category's colour bubble (its lower-right corner), so the label stays the name
    // alone and the column only has to fit the names (design-palette-search.md decision 6). Without a bubble
    // (a plain label in a test) it follows the label.
    const bubble = div.querySelector('.categoryBubble');
    const label = div.querySelector('.blocklyToolboxCategoryLabel') || div;
    const host = bubble || label;
    let badge = div.querySelector(`.${CATEGORY_BADGE_CLASS}`);
    const summary = categorySummary(report, categoryBlockTypes(item), say);
    if (!summary) {
        if (badge) badge.remove();
        return;
    }
    if (!badge || badge.parentNode !== host) {
        if (badge) badge.remove();
        badge = document.createElement('span');
        badge.className = `${CATEGORY_BADGE_CLASS}${bubble ? ` ${CATEGORY_BADGE_CLASS}--corner` : ''}`;
        host.appendChild(badge);
    }
    const html = `<img class="spotpear-category-badge-image" alt="${BADGE_TEXT[summary.state]}" ` +
        `src="${badgeDataUrl(summary.state)}">`;
    if (badge.innerHTML !== html) badge.innerHTML = html;
    badge.dataset.state = summary.state;
    // The feature glyphs live in the tooltip ("Requires i2c, ..."), on the badge and on the whole row.
    badge.title = categoryTitle(summary, say);
    label.title = badge.title;
};

/**
 * Decorate every category of the toolbox.
 * @param {object} workspace - the main workspace
 * @param {?object} report - the last report
 * @param {function(string): string} [say] - says the hover texts in the app's language
 * @returns {number} how many categories got a badge
 */
const decorateToolbox = (workspace, report, say) => {
    const toolbox = workspace && typeof workspace.getToolbox === 'function' ? workspace.getToolbox() : null;
    if (!toolbox || typeof toolbox.getToolboxItems !== 'function') return 0;
    let count = 0;
    toolbox.getToolboxItems().forEach(item => {
        decorateCategory(item, report, say);
        if (item.getDiv && item.getDiv() && item.getDiv().querySelector(`.${CATEGORY_BADGE_CLASS}`)) count++;
    });
    return count;
};

/**
 * Attach the badge updates to a workspace: on every report, on every block created (main workspace and
 * flyout) and on every toolbox re-render (observed on the toolbox DOM).
 * @param {object} ScratchBlocks - scratch-blocks module
 * @param {object} workspace - the main workspace
 * @param {object} vm - the VM
 * @returns {function} detach
 */
const installCapabilityBadges = (ScratchBlocks, workspace, vm) => {
    if (!workspace || !vm || !vm.runtime || !vm.runtime.capabilities) return () => {};
    // Offline (no connect-policy verdict, i.e. no board connected) the badges show nothing as verified.
    const report = () => {
        const checker = vm.runtime.capabilities;
        return checker.compatibility ? checker.report : offlineReport(checker.report);
    };
    const flyoutWorkspace = () => {
        const flyout = typeof workspace.getFlyout === 'function' ? workspace.getFlyout() : null;
        return flyout && typeof flyout.getWorkspace === 'function' ? flyout.getWorkspace() : null;
    };
    const refreshAll = () => {
        updateWorkspaceBadges(workspace, report());
        updateWorkspaceBadges(flyoutWorkspace(), report());
        decorateToolbox(workspace, report(), vm.runtime.sayText);
    };
    const onCreate = ws => event => {
        if (event.type !== ScratchBlocks.Events.BLOCK_CREATE) return;
        (event.ids || [event.blockId]).forEach(id => {
            const block = ws.getBlockById(id);
            if (block) updateBlockBadge(block, report());
        });
    };
    const mainListener = onCreate(workspace);
    workspace.addChangeListener(mainListener);
    let flyoutListener = null;
    let flyoutWs = null;
    const attachFlyout = () => {
        const ws = flyoutWorkspace();
        if (ws && ws !== flyoutWs) {
            flyoutWs = ws;
            flyoutListener = onCreate(ws);
            ws.addChangeListener(flyoutListener);
        }
    };
    attachFlyout();

    let scheduled = null;
    const schedule = () => {
        if (scheduled) return;
        scheduled = setTimeout(() => {
            scheduled = null;
            attachFlyout();
            refreshAll();
        }, 0);
    };
    const onReport = () => schedule();
    vm.on('CAPABILITY_UPDATE', onReport);
    // The offline presentation follows the connect-policy verdict, which changes without a new report.
    vm.on('BOARD_COMPATIBILITY', onReport);
    vm.on('PERIPHERAL_DISCONNECTED', onReport);
    // The pin plan follows every workspace change and re-badges the blocks it flags.
    const detachPinPlan = installPinPlan(ScratchBlocks, workspace, vm,
        () => updateWorkspaceBadges(workspace, report()));
    let observer = null;
    const toolbox = typeof workspace.getToolbox === 'function' ? workspace.getToolbox() : null;
    const toolboxDiv = toolbox && (toolbox.HtmlDiv || (toolbox.getContainer && toolbox.getContainer()));
    if (toolboxDiv && typeof MutationObserver === 'function') {
        observer = new MutationObserver(mutations => {
            // Our own badge edits mutate the labels too: only react to categories being (re)built.
            if (mutations.some(m => m.type === 'childList' && !m.target.closest(`.${CATEGORY_BADGE_CLASS}`) &&
                !(m.target.classList && (m.target.classList.contains('blocklyToolboxCategoryLabel') ||
                    m.target.classList.contains('categoryBubble'))))) schedule();
        });
        observer.observe(toolboxDiv, {childList: true, subtree: true});
    }
    schedule();
    return () => {
        detachPinPlan();
        vm.removeListener('CAPABILITY_UPDATE', onReport);
        vm.removeListener('BOARD_COMPATIBILITY', onReport);
        vm.removeListener('PERIPHERAL_DISCONNECTED', onReport);
        workspace.removeChangeListener(mainListener);
        if (flyoutWs && flyoutListener) flyoutWs.removeChangeListener(flyoutListener);
        if (observer) observer.disconnect();
        if (scheduled) clearTimeout(scheduled);
    };
};

export {
    CATEGORY_BADGE_CLASS,
    categoryBlockTypes,
    categorySummary,
    categoryTitle,
    decorateCategory,
    decorateToolbox,
    installCapabilityBadges,
    offlineReport,
    stateOf,
    updateBlockBadge,
    updateWorkspaceBadges
};
