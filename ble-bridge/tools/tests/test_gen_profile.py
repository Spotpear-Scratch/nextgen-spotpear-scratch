"""The generated firmware header / TS constants are up to date with profile.json."""
import subprocess
import sys
from pathlib import Path

from spotpear_ble_serial import cli

TOOLS = Path(__file__).resolve().parents[1]


def test_gen_profile_check_exits_0():
    r = subprocess.run([sys.executable, str(TOOLS / "gen_profile.py"), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "up to date" in r.stdout


def test_cli_gen_check():
    assert cli.main(["gen-check"]) == 0
