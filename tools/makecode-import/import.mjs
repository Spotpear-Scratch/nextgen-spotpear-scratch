#!/usr/bin/env node
// Import a MakeCode micro:bit extension as a draft SpotPear block pack, from a folder on disk.
//
//   node tools/makecode-import/import.mjs <extension-dir> <out-dir>
//
// A command-line front end to @spotpear/makecode-import (openblocks/packages/spotpear-makecode-import, built
// with `npm run build` there), the same importer the editor runs on a GitHub URL. <extension-dir> holds the
// extension's pxt.json and the files it lists; they are read as data and never run. It writes into <out-dir>:
//   pack.json, blocks.json   the draft pack (checked with @spotpear/boards' validators)
//   <module>.py              the TypeScript translated to MicroPython for the micro:bit V2
//   locales/<lang>.json      the extension's block translations, by opcode
//   report.md                what was translated, and everything that needs a person
//
// See README.MakeCode.md, section 5.2, for where this fits.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const ts = require(path.join(repoRoot, 'openblocks/node_modules/typescript'));
const { importExtension, formatReport } = await import(
    path.join(repoRoot, 'openblocks/packages/spotpear-makecode-import/dist/index.js'));

const [extDir, outDir] = process.argv.slice(2);
if (!extDir || !outDir) {
    console.error('usage: import.mjs <extension-dir> <out-dir>');
    process.exit(2);
}

// pxt.json, the files it lists and every _locales/<lang>/*-strings.json
const files = { 'pxt.json': fs.readFileSync(path.join(extDir, 'pxt.json'), 'utf8') };
for (const f of JSON.parse(files['pxt.json']).files || []) {
    const p = path.join(extDir, f);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) files[f] = fs.readFileSync(p, 'utf8');
}
const localeDir = path.join(extDir, '_locales');
if (fs.existsSync(localeDir)) {
    for (const lang of fs.readdirSync(localeDir)) {
        if (!fs.statSync(path.join(localeDir, lang)).isDirectory()) continue;
        for (const f of fs.readdirSync(path.join(localeDir, lang)).filter(x => x.endsWith('-strings.json'))) {
            files[`_locales/${lang}/${f}`] = fs.readFileSync(path.join(localeDir, lang, f), 'utf8');
        }
    }
}

let result;
try {
    result = await importExtension(files, { typescript: ts, source: { url: path.resolve(extDir) } });
} catch (e) {
    if (e.name !== 'ImportError') throw e;
    console.error(e.message);
    process.exit(1);
}

fs.mkdirSync(path.join(outDir, 'locales'), { recursive: true });
const json = value => JSON.stringify(value, null, 2) + '\n';
fs.writeFileSync(path.join(outDir, 'pack.json'), json(result.pack));
fs.writeFileSync(path.join(outDir, 'blocks.json'), json(result.blocks));
fs.writeFileSync(path.join(outDir, result.pack.driver), result.driver);
for (const [lang, strings] of Object.entries(result.locales)) {
    fs.writeFileSync(path.join(outDir, 'locales', `${lang}.json`), json(strings));
}
const md = formatReport(result.report);
fs.writeFileSync(path.join(outDir, 'report.md'), md);
console.log(md.split('\n').slice(0, 9).join('\n'));
