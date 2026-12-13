"""tools/release.py: publish a staged board image as a GitHub release (docs/design-repo-migration.md 4-5)."""
import hashlib
import json
import os

import pytest

import release


def staged_board(tmp_path, version="abc1234567", corrupt=False):
    board = tmp_path / "board"
    folder = board / "firmware" / version
    folder.mkdir(parents=True)
    files = {"bootloader.bin": b"BOOT" * 4, "micropython.bin": b"APP!" * 8}
    images = []
    for name, data in files.items():
        (folder / name).write_bytes(data)
        images.append({"name": name, "addr": "0x0", "url": f"firmware/{version}/{name}", "size": len(data),
                       "sha256": hashlib.sha256(b"tampered" if corrupt and name == "micropython.bin" else data).hexdigest()})
    (folder / "firmware.json").write_text("{}")
    (board / "manifest.json").write_text(json.dumps({"id": "spotpear-c3-minitv-144", "firmware": {
        "version": version, "apiVersion": "1.9.0", "release": f"fw-spotpear-c3-minitv-144-1.9.0-{version}",
        "images": images}}))
    lic = tmp_path / "LICENSE"
    lic.write_text("MIT")
    return board, lic


def test_dry_run_lists_the_release(tmp_path, capsys):
    board, lic = staged_board(tmp_path)
    out_dir = tmp_path / "out"
    rc = release.main(["--board-dir", str(board), "--repo", "Org/repo", "--license", f"MicroPython={lic}",
                       "--work-dir", str(out_dir), "--dry-run"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "gh release create fw-spotpear-c3-minitv-144-1.9.0-abc1234567 --repo Org/repo" in out
    for name in ("bootloader.bin", "micropython.bin", "firmware.json", "SHA256SUMS", "LICENSE-MicroPython.txt"):
        assert name in out
    sums = (out_dir / "SHA256SUMS").read_text()
    assert f"{hashlib.sha256(b'APP!' * 8).hexdigest()}  micropython.bin" in sums
    assert (out_dir / "LICENSE-MicroPython.txt").read_text() == "MIT"


def test_a_file_that_does_not_match_the_manifest_is_refused(tmp_path, capsys):
    board, lic = staged_board(tmp_path, corrupt=True)
    rc = release.main(["--board-dir", str(board), "--repo", "Org/repo", "--work-dir", str(tmp_path / "o"), "--dry-run"])
    assert rc == 1
    assert "micropython.bin does not match the manifest" in capsys.readouterr().err


def test_missing_release_name_or_images(tmp_path, capsys):
    board, _ = staged_board(tmp_path)
    m = json.loads((board / "manifest.json").read_text())
    del m["firmware"]["release"]
    (board / "manifest.json").write_text(json.dumps(m))
    assert release.main(["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o"), "--dry-run"]) == 1
    assert "no firmware.release" in capsys.readouterr().err
    os.remove(board / "firmware" / "abc1234567" / "micropython.bin")
    m["firmware"]["release"] = "fw-x"
    (board / "manifest.json").write_text(json.dumps(m))
    assert release.main(["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o"), "--dry-run"]) == 1
    assert "missing" in capsys.readouterr().err


def test_publishing_calls_gh_and_refuses_an_existing_release(tmp_path, monkeypatch):
    board, lic = staged_board(tmp_path)
    calls = []

    def fake_run(argv, **kwargs):
        calls.append(argv)

        class R:
            returncode = 0 if argv[:3] == ["gh", "release", "view"] else 0
        return R()
    monkeypatch.setattr(release.subprocess, "run", fake_run)
    # `gh release view` succeeding means the release exists already: refused, nothing uploaded
    assert release.main(["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o")]) == 1
    assert [c[:3] for c in calls] == [["gh", "release", "view"]]

    calls.clear()

    def fake_run_new(argv, **kwargs):
        calls.append(argv)

        class R:
            returncode = 1 if argv[:3] == ["gh", "release", "view"] else 0
        return R()
    monkeypatch.setattr(release.subprocess, "run", fake_run_new)
    assert release.main(["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o")]) == 0
    assert [c[:3] for c in calls] == [["gh", "release", "view"], ["gh", "release", "create"]]
    create = calls[1]
    assert create[3] == "fw-spotpear-c3-minitv-144-1.9.0-abc1234567" and "--repo" in create
    assert any(arg.endswith("SHA256SUMS") for arg in create)


def test_the_tag_points_at_the_commit_the_image_was_built_from(tmp_path, monkeypatch, capsys):
    # gh tags the default branch's tip unless told otherwise; the image's version names its own commit
    board, lic = staged_board(tmp_path)
    calls = []
    full = "abc1234567" + "0" * 30

    def fake_run(argv, **kwargs):
        calls.append(argv)

        class R:
            returncode = 1 if argv[:3] == ["gh", "release", "view"] else 0
            stdout = full + "\n"
        return R()
    monkeypatch.setattr(release.subprocess, "run", fake_run)
    # with a licence attached: its copy once overwrote the commit (the tag became a file path)
    assert release.main(["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o"),
                         "--license", f"MicroPython={lic}", "--git-dir", str(tmp_path)]) == 0
    assert calls[0][:2] == ["git", "-C"] and calls[0][-1] == "abc1234567^{commit}"
    create = next(c for c in calls if c[:3] == ["gh", "release", "create"])
    assert create[create.index("--target") + 1] == full
    # a firmware release never takes "Latest" from the editor's own release
    assert "--latest=false" in create

    # a version that is no commit of the repository (an unversioned build) is refused before anything is published
    calls.clear()

    def no_commit(argv, **kwargs):
        calls.append(argv)

        class R:
            returncode = 128 if argv[0] == "git" else 0
            stdout = ""
        return R()
    monkeypatch.setattr(release.subprocess, "run", no_commit)
    assert release.main(["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o"),
                         "--git-dir", str(tmp_path)]) == 1
    assert "not a commit of" in capsys.readouterr().err
    assert all(c[0] == "git" for c in calls)
