"""Copy docs/makecode/makecode-native-extensions.md into README.MakeCode.md.

Replaces whatever sits between the survey-table markers. Run from the repository root:
    python3 -I tools/makecode-survey/update_readme.py
"""
import re

README = 'README.MakeCode.md'
TABLE = 'docs/makecode/makecode-native-extensions.md'
START, END = '<!-- survey-table:start -->', '<!-- survey-table:end -->'

text = open(README, encoding='utf-8').read()
table = open(TABLE, encoding='utf-8').read().strip('\n')
new, n = re.subn(re.escape(START) + '.*?' + re.escape(END),
                 lambda _: f'{START}\n{table}\n\n{END}', text, flags=re.S)
if n != 1:
    raise SystemExit(f'expected one survey-table block in {README}, found {n}')
open(README, 'w', encoding='utf-8').write(new)
print('updated', README)
