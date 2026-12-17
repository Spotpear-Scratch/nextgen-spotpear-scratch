"""tools/makecode-import/firmware/function-table.py check: the append-only rule of the function tables
(cmodules/spotpear_codal/function-table.txt and the micro:bit's), which tools/check-function-tables.sh runs in CI."""
import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
TOOL = os.path.join(REPO, "tools", "makecode-import", "firmware", "function-table.py")
TABLES = [os.path.join(REPO, "board-firmware", "cmodules", "spotpear_codal", "function-table.txt"),
          os.path.join(REPO, "tools", "makecode-import", "firmware", "function-table.txt")]


def check(tmp_path, old, new):
    (tmp_path / "old.txt").write_text(old)
    (tmp_path / "new.txt").write_text(new)
    return subprocess.run([sys.executable, "-I", TOOL, "check", str(tmp_path / "old.txt"), str(tmp_path / "new.txt")],
                          capture_output=True, text=True)


OLD = "@abi 1\n# a comment\nalpha\nbeta = beta_impl  # alias\ngamma\n"


def test_unchanged_and_appended_pass(tmp_path):
    assert check(tmp_path, OLD, OLD).returncode == 0
    r = check(tmp_path, OLD, OLD + "delta\nepsilon\n")
    assert r.returncode == 0 and "3 entries kept, 2 appended" in r.stdout


def test_comments_and_blank_lines_do_not_count(tmp_path):
    assert check(tmp_path, OLD, OLD.replace("# a comment\n", "\n# another\n\n") + "# end\n").returncode == 0


def test_removed_entry_fails(tmp_path):
    r = check(tmp_path, OLD, OLD.replace("beta = beta_impl  # alias\n", ""))
    assert r.returncode != 0 and "entry 1 was beta = beta_impl" in r.stderr


def test_reordered_entries_fail(tmp_path):
    assert check(tmp_path, OLD, "@abi 1\nalpha\ngamma\nbeta = beta_impl\n").returncode != 0


def test_changed_target_fails(tmp_path):
    assert check(tmp_path, OLD, OLD.replace("beta_impl", "beta_other")).returncode != 0


def test_inserted_entry_fails(tmp_path):
    assert check(tmp_path, OLD, OLD.replace("gamma\n", "delta\ngamma\n")).returncode != 0


def test_truncated_table_fails(tmp_path):
    assert check(tmp_path, OLD, "@abi 1\nalpha\nbeta = beta_impl\n").returncode != 0


def test_new_abi_starts_a_new_list(tmp_path):
    r = check(tmp_path, OLD, "@abi 2\ngamma\n")
    assert r.returncode == 0 and "a new table" in r.stdout


def test_committed_tables_keep_their_baselines(tmp_path):
    for table in TABLES:
        baseline = table[:-len(".txt")] + ".baseline.txt"
        r = subprocess.run([sys.executable, "-I", TOOL, "check", baseline, table], capture_output=True, text=True)
        assert r.returncode == 0, r.stderr
