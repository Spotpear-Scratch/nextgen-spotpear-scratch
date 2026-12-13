#!/usr/bin/env node
/**
 * Golden-reference harness for the OLD OpenBlock Python generator (spotpear device).
 *
 *   node gen.mjs <blocks.xml>            print Blockly.Python.workspaceToCode() for the XML program
 *   node gen.mjs --list-blocks           list every defined block type (tab: has python generator?)
 *   node gen.mjs --describe <opcode>     dump block JSON / default XML / live inputs+fields of a block
 *   node gen.mjs --dump-block-json       refresh block-json/spotpear.json from the old VM
 *   node gen.mjs --table                 markdown table of every spotpear opcode's inputs/fields (for README)
 *   node gen.mjs --regen-fixtures        (re)write fixtures/*.expected.py from fixtures/*.xml
 *   node gen.mjs --check-fixtures        diff current output against fixtures/*.expected.py (exit 1 on drift);
 *                                        fixtures that use an opcode of intentional-changes.json must also have
 *                                        our own reviewed output under fixtures/expected-new/ (printed as exceptions)
 *
 * Environment:
 *   LEGACY_VM_DIR   path to the old openblock-vm checkout (with node_modules). Set to '' to force
 *                   the block-json snapshot. Default: ../Web-Polyfill-Serial/openblock-vm next to the repository
 */
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(HERE, 'fixtures');

const {loadScratchBlocks} = require('./lib/load-legacy.cjs');
const {loadDeviceCategories, writeSnapshot} = require('./lib/legacy-vm.cjs');
const {defineDeviceBlocks} = require('./lib/define-blocks.cjs');

function usage (code = 0) {
    const text = `usage:
  node gen.mjs <blocks.xml>          generate Python (old generator) for a scratch-blocks XML program
  node gen.mjs --list-blocks         list all defined block types
  node gen.mjs --describe <opcode>   dump block JSON, default XML and live input/field names
  node gen.mjs --dump-block-json     refresh block-json/spotpear.json from the old VM
  node gen.mjs --table               print the README markdown table of spotpear opcodes / inputs / fields
  node gen.mjs --regen-fixtures      rewrite fixtures/*.expected.py
  node gen.mjs --check-fixtures      compare fixtures/*.xml output with *.expected.py
options: --snapshot   use block-json/spotpear.json instead of running the old VM
`;
    (code ? process.stderr : process.stdout).write(text);
    process.exit(code);
}

/** Load everything and define the device blocks. Returns {Blockly, categories, source}. */
async function boot (opts) {
    const Blockly = loadScratchBlocks();
    const {categories, source} = await loadDeviceCategories({forceSnapshot: opts.snapshot, quiet: opts.quiet});
    const defined = defineDeviceBlocks(Blockly, categories);
    return {Blockly, categories, source, defined};
}

/**
 * Run fn(workspace) on a fresh headless workspace. Several old block definitions
 * (control_forever, control_repeat, ...) read Blockly.mainWorkspace.options.pathToMedia in
 * init(), which Blockly.inject() would normally set, so it is pointed at this workspace.
 */
function withWorkspace (Blockly, fn) {
    const workspace = new Blockly.Workspace({pathToMedia: './static/blocks-media/'});
    const previousMain = Blockly.mainWorkspace;
    Blockly.mainWorkspace = workspace;
    try {
        return fn(workspace);
    } finally {
        Blockly.mainWorkspace = previousMain;
        workspace.dispose();
    }
}

function generate (Blockly, xmlText) {
    return withWorkspace(Blockly, workspace => {
        const dom = Blockly.Xml.textToDom(xmlText);
        Blockly.Xml.domToWorkspace(dom, workspace);
        return Blockly.Python.workspaceToCode(workspace);
    });
}

function describeLiveBlock (Blockly, type) {
    return withWorkspace(Blockly, workspace => {
        const block = workspace.newBlock(type);
        const out = {
            type,
            shape: block.outputConnection ? 'reporter' :
                (block.previousConnection ? 'stack' : (block.nextConnection ? 'hat' : 'other')),
            outputCheck: block.outputConnection ? block.outputConnection.check_ : undefined,
            inputs: []
        };
        for (const input of block.inputList) {
            const kind = input.type === Blockly.INPUT_VALUE ? 'value' :
                (input.type === Blockly.NEXT_STATEMENT ? 'statement' : 'dummy');
            const entry = {kind, name: input.name || null};
            if (input.connection && input.connection.check_) entry.check = input.connection.check_;
            entry.fields = input.fieldRow
                .filter(f => f.name)
                .map(f => {
                    const fld = {name: f.name, field: f.constructor && f.constructor.name || typeof f, value: f.getValue()};
                    if (typeof f.getOptions === 'function') {
                        try { fld.options = f.getOptions(); } catch (e) { /* dynamic */ }
                    }
                    return fld;
                });
            out.inputs.push(entry);
        }
        return out;
    });
}

function findDeviceBlock (categories, opcode) {
    for (const cat of categories) {
        for (const entry of cat.menus) if (entry.json && entry.json.type === opcode) return {category: cat, entry, kind: 'menu'};
        for (const entry of cat.blocks) if (entry !== '---' && entry.json && entry.json.type === opcode) return {category: cat, entry, kind: 'block'};
    }
    return null;
}

/**
 * Markdown table describing, for every device opcode, how to author its XML:
 * derived from the VM's block JSON (args) and default XML (shadow types, field names, defaults).
 */
function opcodeTable (Blockly, categories) {
    const esc = t => String(t).replace(/\|/g, '\\|');
    // "0, 1, 2, ... 83" is not useful in a table; collapse long consecutive integer ranges.
    const optionList = options => {
        const values = options.map(o => o[1]);
        const ints = values.map(Number);
        if (values.length > 8 && ints.every((v, i) => Number.isInteger(v) && (i === 0 || v === ints[i - 1] + 1))) {
            return `${values[0]}..${values[values.length - 1]} (${values.length} values)`;
        }
        return values.join(', ');
    };
    const lines = [
        '| opcode | kind | Python gen | block text | XML authoring: inputs / fields |',
        '|---|---|---|---|---|'
    ];
    const shadowRe = /<value name="([^"]+)"><shadow type="([^"]+)">(?:<field name="([^"]+)">([^<]*)<\/field>)?<\/shadow><\/value>/g;
    for (const cat of categories) {
        const rows = [];
        for (const entry of cat.menus) {
            const arg = entry.json.args0[0];
            rows.push(`| \`${entry.json.type}\` | menu (shadow) | ${typeof Blockly.Python[entry.json.type] === 'function' ? 'yes' : 'no'} | dropdown | ` +
                `\`<shadow type="${entry.json.type}"><field name="${arg.name}">v</field></shadow>\` v in ${esc(optionList(arg.options))} |`);
        }
        for (const entry of cat.blocks) {
            if (entry === '---') continue;
            const json = entry.json;
            const kind = json.output ? `reporter (${json.output})` : (json.previousStatement === null ? 'command' : 'hat');
            const shadows = {};
            let m;
            while ((m = shadowRe.exec(entry.xml)) !== null) shadows[m[1]] = {type: m[2], field: m[3], value: m[4]};
            const parts = [];
            for (const arg of json.args0 || []) {
                if (arg.type === 'input_value') {
                    const sh = shadows[arg.name];
                    parts.push(sh ?
                        `\`<value name="${arg.name}">\` shadow \`${sh.type}\`${sh.field ? ` field \`${sh.field}\`` : ''}${sh.value ? ` default \`${esc(sh.value)}\`` : ''}` :
                        `\`<value name="${arg.name}">\`${arg.check ? ` (${arg.check})` : ''}`);
                } else if (arg.type === 'field_dropdown') {
                    parts.push(`\`<field name="${arg.name}">\` in ${esc(optionList(arg.options))}`);
                } else {
                    parts.push(`${arg.type} \`${arg.name || ''}\``);
                }
            }
            rows.push(`| \`${json.type}\` | ${kind} | ${typeof Blockly.Python[json.type] === 'function' ? 'yes' : 'no'} | ${esc(json.message0)} | ${parts.join('; ') || '(none)'} |`);
        }
        lines.push(`| **${cat.id}** (${esc(cat.name)}) | | | | |`, ...rows);
    }
    return `${lines.join('\n')}\n`;
}

function listFixtures () {
    return fs.readdirSync(FIXTURES_DIR).filter(f => f.endsWith('.xml')).sort();
}

const INTENTIONAL_CHANGES_FILE = path.join(HERE, 'intentional-changes.json');
const EXPECTED_NEW_DIR = path.join(FIXTURES_DIR, 'expected-new');

/**
 * The opcodes whose Python deliberately differs from the OLD generator (TODO 37), with their reasons.
 * @returns {Map<string, string>} opcode -> reason
 */
function loadIntentionalChanges () {
    if (!fs.existsSync(INTENTIONAL_CHANGES_FILE)) return new Map();
    const {changes} = JSON.parse(fs.readFileSync(INTENTIONAL_CHANGES_FILE, 'utf8'));
    return new Map(changes.map(c => [c.opcode, c.reason]));
}

/**
 * The listed opcodes a fixture uses.
 * @param {string} xml - the fixture's XML
 * @param {Map<string, string>} changes - the intentional changes
 * @returns {Array<string>} the opcodes, in order of first use
 */
function changedOpcodesIn (xml, changes) {
    const seen = [];
    for (const m of xml.matchAll(/type="([A-Za-z0-9_]+)"/g)) {
        if (changes.has(m[1]) && !seen.includes(m[1])) seen.push(m[1]);
    }
    return seen;
}

async function main (argv) {
    const opts = {snapshot: false, quiet: false};
    const positional = [];
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--snapshot') opts.snapshot = true;
        else if (a === '--quiet' || a === '-q') opts.quiet = true;
        else if (a === '--help' || a === '-h') usage(0);
        else if (a === '--list-blocks') opts.cmd = 'list';
        else if (a === '--describe') { opts.cmd = 'describe'; opts.opcode = argv[++i]; }
        else if (a === '--dump-block-json') opts.cmd = 'dump';
        else if (a === '--table') opts.cmd = 'table';
        else if (a === '--regen-fixtures') opts.cmd = 'regen';
        else if (a === '--check-fixtures') opts.cmd = 'check';
        else if (a.startsWith('--')) { process.stderr.write(`unknown option ${a}\n`); usage(2); }
        else positional.push(a);
    }
    if (!opts.cmd) {
        if (positional.length !== 1) usage(2);
        opts.cmd = 'gen';
        opts.file = positional[0];
    }

    const {Blockly, categories, source, defined} = await boot(opts);

    switch (opts.cmd) {
    case 'gen': {
        const xml = fs.readFileSync(opts.file, 'utf8');
        process.stdout.write(generate(Blockly, xml));
        break;
    }
    case 'list': {
        const types = Object.keys(Blockly.Blocks).sort();
        for (const t of types) {
            const hasGen = typeof Blockly.Python[t] === 'function';
            const origin = defined.includes(t) ? 'device' : 'builtin';
            process.stdout.write(`${t}\t${origin}\t${hasGen ? 'python' : '-'}\n`);
        }
        break;
    }
    case 'describe': {
        if (!opts.opcode) usage(2);
        if (!Blockly.Blocks[opts.opcode]) {
            process.stderr.write(`unknown block type "${opts.opcode}" (see --list-blocks)\n`);
            process.exit(1);
        }
        const dev = findDeviceBlock(categories, opts.opcode);
        const report = {
            opcode: opts.opcode,
            origin: dev ? `device (${dev.kind}, category ${dev.category.id})` : 'builtin (blocks_compressed_vertical)',
            hasPythonGenerator: typeof Blockly.Python[opts.opcode] === 'function',
            blockJson: dev ? dev.entry.json : undefined,
            defaultXml: dev && dev.entry.xml ? dev.entry.xml : undefined,
            live: describeLiveBlock(Blockly, opts.opcode)
        };
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        break;
    }
    case 'table': {
        process.stdout.write(opcodeTable(Blockly, categories));
        break;
    }
    case 'dump': {
        if (opts.snapshot) { process.stderr.write('--dump-block-json needs the real VM (do not pass --snapshot)\n'); process.exit(2); }
        const file = writeSnapshot({source, categories});
        process.stderr.write(`wrote ${path.relative(process.cwd(), file)} from ${source}\n`);
        break;
    }
    case 'regen': {
        for (const f of listFixtures()) {
            const xml = fs.readFileSync(path.join(FIXTURES_DIR, f), 'utf8');
            const out = path.join(FIXTURES_DIR, f.replace(/\.xml$/, '.expected.py'));
            fs.writeFileSync(out, generate(Blockly, xml));
            process.stderr.write(`wrote ${path.relative(process.cwd(), out)}\n`);
        }
        break;
    }
    case 'check': {
        // Byte-identity with the OLD generator for every fixture. Fixtures that use an opcode listed in
        // intentional-changes.json (the C3 blocks retargeted to the board's own API) keep that check, and
        // additionally need our own reviewed output under fixtures/expected-new/, which the new generator's
        // test-suite (@spotpear/python-generator test/fixtures.test.js) compares its output with. An
        // expected-new file for a fixture without listed opcodes is stale and fails too.
        const changes = loadIntentionalChanges();
        let failures = 0;
        const exceptions = [];
        for (const f of listFixtures()) {
            const xml = fs.readFileSync(path.join(FIXTURES_DIR, f), 'utf8');
            const expectedFile = path.join(FIXTURES_DIR, f.replace(/\.xml$/, '.expected.py'));
            const newFile = path.join(EXPECTED_NEW_DIR, f.replace(/\.xml$/, '.expected.py'));
            const actual = generate(Blockly, xml);
            const expected = fs.existsSync(expectedFile) ? fs.readFileSync(expectedFile, 'utf8') : null;
            const changed = changedOpcodesIn(xml, changes);
            let status = actual === expected ? 'ok   ' : 'DRIFT';
            let note = expected === null ? ' (missing .expected.py)' : '';
            if (changed.length) {
                if (fs.existsSync(newFile)) {
                    const lines = fs.readFileSync(newFile, 'utf8').split('\n').length;
                    note += ` (intentional changes: ${changed.join(', ')}; new output in expected-new/, ${lines} lines)`;
                    exceptions.push({fixture: f, opcodes: changed});
                } else {
                    status = 'DRIFT';
                    note += ` (uses ${changed.join(', ')} but fixtures/expected-new/${path.basename(newFile)} is missing)`;
                }
            } else if (fs.existsSync(newFile)) {
                status = 'DRIFT';
                note += ' (stale fixtures/expected-new file: no intentional change applies)';
            }
            if (status === 'DRIFT') failures++;
            process.stdout.write(`${status} ${f}${note}\n`);
        }
        if (exceptions.length) {
            process.stdout.write(`documented exceptions (intentional-changes.json):\n`);
            for (const [opcode, reason] of changes) {
                const used = exceptions.filter(e => e.opcodes.includes(opcode)).map(e => e.fixture);
                process.stdout.write(`  ${opcode}: ${reason}${used.length ? ` [${used.join(', ')}]` : ' [no fixture]'}\n`);
            }
        }
        process.stdout.write(`${failures ? `${failures} fixture(s) differ` : 'all fixtures match'} (blocks from ${source})\n`);
        process.exitCode = failures ? 1 : 0;
        break;
    }
    default:
        usage(2);
    }
}

main(process.argv.slice(2)).then(
    () => { process.stdout.write('', () => process.exit(process.exitCode || 0)); },
    err => {
        process.stderr.write(`${err && err.stack || err}\n`);
        process.exit(1);
    }
);
