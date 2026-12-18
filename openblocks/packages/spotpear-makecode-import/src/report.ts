import type { ImportReport } from './types'

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/`/g, "'")

/**
 * The import report as Markdown (the command-line importer writes it to `report.md`).
 * @param report - the report of importExtension
 * @returns the Markdown text
 */
export function formatReport(report: ImportReport): string {
  const { extension: ext, checks } = report
  const md: string[] = [`# Import report: ${ext.name} ${ext.version}`.trimEnd(), '']
  if (report.source) md.push(`Source: ${report.source.url}`, '')
  md.push(
    `- Functions translated cleanly: ${report.translated.length}`,
    `- Items needing a person: ${report.flagged.length}`,
    `- Functions bound to C++ (need a native module): ${report.native.length}`,
    `- Event functions: ${report.events.length}, of which became hat blocks: ${report.events.filter((e) => e.hat).length}`,
    `- Blocks: ${report.blockCount}, menus: ${report.menuCount}, translations: ${report.languages.join(', ') || 'none'}`,
    `- pack.json check: ${checks.pack.ok ? 'passes' : 'fails'}; blocks.json check: ${checks.blocks.ok ? 'passes' : 'fails'}`,
    '',
  )
  if (!checks.pack.ok || !checks.blocks.ok) {
    md.push('## Validator messages', '', ...[...checks.pack.errors, ...checks.blocks.errors].map((x) => `- ${x}`), '')
  }
  if (report.droppedBlocks.length) {
    md.push('## Blocks left out', '', '| Block | Why |', '|---|---|')
    for (const b of report.droppedBlocks) md.push(`| ${b.opcode} | ${cell(b.reason)} |`)
    md.push('')
  }
  if (report.native.length || report.cppFiles.length) {
    md.push('## C++', '')
    if (report.cppFiles.length) md.push(`C++ files: ${report.cppFiles.join(', ')}`, '')
    if (report.nativeModules.length) {
      md.push(
        `Native modules: ${report.nativeModules.map((m) => `${m.module} (${m.functions.join(', ')})`).join('; ')}`,
        '',
      )
    }
    if (report.nativeBlocks.length) md.push(`Blocks that need them: ${report.nativeBlocks.join(', ')}`, '')
    if (report.native.length) {
      md.push('| Function | MakeCode shim | Calls native module |', '|---|---|---|')
      for (const n of report.native) md.push(`| ${n.name} | \`${n.shim}\` | \`${n.module}\` |`)
      md.push('')
    }
  }
  if (report.events.length) {
    md.push(
      '## Event blocks',
      '',
      'Functions that take a handler become hat blocks (Events); the driver notes the event and the hat runs from',
      "the program's loop.",
      '',
    )
    for (const ev of report.events) {
      md.push(`- ${ev.name}: \`${ev.block}\` ${ev.hat ? `-> hat ${ev.hat}` : `(no hat: ${ev.reason ?? 'unknown'})`}`)
    }
    md.push('')
  }
  if (report.flagged.length) {
    md.push('## Needs a person', '', '| Function | Where | Why | Code |', '|---|---|---|---|')
    for (const f of report.flagged) md.push(`| ${f.name} | ${f.where} | ${cell(f.reason)} | \`${cell(f.code)}\` |`)
    md.push('')
  }
  if (report.dependencies.length) {
    md.push('## Dependencies', '')
    for (const d of report.dependencies) {
      const what = d.status === 'imported' ? `imported as the draft pack ${d.pack}` : (d.status ?? d.kind)
      md.push(`- ${d.name}: ${d.spec}: ${what}${d.note ? ` (${d.note})` : ''}`)
    }
    md.push('')
  }
  if (report.settings.length) {
    md.push('## Board settings', '', 'What the extension asks of the board, from its pxt.json yotta.config:', '')
    for (const entry of report.settings) {
      const values = Object.entries(entry.values).map(([id, value]) => `${id} = ${value}`)
      md.push(`- ${entry.board}: ${values.join(', ')}`)
    }
    md.push('')
  }
  if (report.warnings.length) md.push('## Notes', '', ...report.warnings.map((n) => `- ${n}`), '')
  return md.join('\n')
}
