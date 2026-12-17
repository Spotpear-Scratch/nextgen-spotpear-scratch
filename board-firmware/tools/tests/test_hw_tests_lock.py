"""board-firmware/hw-tests/with-lock.sh and run.sh: the board lock (no board needed)."""
import os
import signal
import subprocess
import time

import pytest

HW = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "hw-tests")
WITH_LOCK = os.path.join(HW, "with-lock.sh")
RUN = os.path.join(HW, "run.sh")


@pytest.fixture
def locks(tmp_path):
    d = tmp_path / "locks"
    env = dict(os.environ, SPOTPEAR_LOCK_DIR=str(d))
    return d, env


def lock(env, *args, **kw):
    return subprocess.run([WITH_LOCK] + list(args), env=env, capture_output=True, text=True, timeout=30, **kw)


def test_runs_the_command_and_releases_the_lock(locks, tmp_path):
    d, env = locks
    marker = tmp_path / "ran"
    p = lock(env, "ttyACM0", "me test", "--", "sh", "-c", 'cat "$0/ttyACM0/owner" > "$1"', str(d), str(marker))
    assert p.returncode == 0, p.stderr
    owner = marker.read_text()
    assert owner.startswith("me test ") and " pid " in owner  # who holds it, for whoever finds it held
    assert not (d / "ttyACM0").exists()


def test_held_lock_runs_nothing_and_exits_75(locks, tmp_path):
    d, env = locks
    (d / "ttyACM0").mkdir(parents=True)
    (d / "ttyACM0" / "owner").write_text("another agent flashing\n")
    marker = tmp_path / "ran"
    p = lock(env, "ttyACM0", "me", "--", "touch", str(marker))
    assert p.returncode == 75
    assert "another agent flashing" in p.stderr
    assert not marker.exists()
    assert (d / "ttyACM0" / "owner").read_text() == "another agent flashing\n"  # never broken


def test_other_ports_are_independent(locks):
    d, env = locks
    (d / "ttyACM0").mkdir(parents=True)
    assert lock(env, "ttyACM2", "me", "--", "true").returncode == 0


def test_command_failure_is_passed_on_and_the_lock_released(locks):
    d, env = locks
    p = lock(env, "ttyACM0", "me", "--", "sh", "-c", "exit 3")
    assert p.returncode == 3
    assert not (d / "ttyACM0").exists()


@pytest.mark.parametrize("args", [["ttyACM0", "me", "--"], ["/dev/ttyACM0", "me", "--", "true"], ["..", "me", "true"]])
def test_usage_errors(locks, args):
    d, env = locks
    assert lock(env, *args).returncode == 64
    assert not d.exists() or not any(p.name.startswith("tty") for p in d.iterdir())


def test_ctrl_c_releases_the_lock(locks):
    d, env = locks
    p = subprocess.Popen([WITH_LOCK, "ttyACM0", "me", "--", "sleep", "30"], env=env, start_new_session=True)
    try:
        for _ in range(100):
            if (d / "ttyACM0" / "owner").exists():
                break
            time.sleep(0.05)
        assert (d / "ttyACM0").exists()
        os.killpg(p.pid, signal.SIGINT)  # what Ctrl-C in a terminal does
        assert p.wait(timeout=10) == 130
    finally:
        if p.poll() is None:
            os.killpg(p.pid, signal.SIGKILL)
    assert not (d / "ttyACM0").exists()


def test_run_sh_goes_through_the_lock(locks, tmp_path):
    d, env = locks
    port = tmp_path / "ttyFAKE0"
    port.write_text("")
    (d / "ttyFAKE0").mkdir(parents=True)
    (d / "ttyFAKE0" / "owner").write_text("someone else\n")
    p = subprocess.run([RUN, "--port", str(port), "c3", "info"], env=env, capture_output=True, text=True, timeout=30)
    assert p.returncode == 75
    assert "someone else" in p.stderr


def test_run_sh_usage(locks):
    d, env = locks
    env = {k: v for k, v in env.items() if not k.startswith("HWT_PORT_")}
    p = subprocess.run([RUN, "c3", "info"], env=env, capture_output=True, text=True, timeout=30)
    assert p.returncode == 64 and "--port" in p.stderr
    assert subprocess.run([RUN], env=env, capture_output=True, timeout=30).returncode == 64
