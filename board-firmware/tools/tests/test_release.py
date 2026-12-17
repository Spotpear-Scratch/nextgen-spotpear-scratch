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


def staged_alternative(tmp_path, headers_ok=True):
    """The BBC micro:bit's shape: the official images, and the SpotPear firmware as an alternative."""
    board = tmp_path / "board"
    version = "2.1.2_spotpear2"
    folder = board / "firmware" / version
    folder.mkdir(parents=True)
    hexdata, bundle = b":00000001FF\n", b"headers"
    (folder / "spotpear.hex").write_bytes(hexdata)
    (folder / "spotpear-microbit-abi1.headers.tar.gz").write_bytes(bundle)
    (folder / "README.md").write_text("what it is")
    (folder / "LICENSE-CODAL.txt").write_text("MIT")
    (folder / "firmware.json").write_text(json.dumps({"headers": {
        "file": "spotpear-microbit-abi1.headers.tar.gz", "size": len(bundle),
        "sha256": hashlib.sha256(bundle if headers_ok else b"other").hexdigest()}}))
    (board / "manifest.json").write_text(json.dumps({"id": "bbc-microbit", "firmware": {
        "version": "1.1.1_2.1.2", "flasher": "daplink", "release": "fw-bbc-microbit-1.1.1_2.1.2", "images": [],
        "alternatives": [{"id": "spotpear", "name": "SpotPear micro:bit firmware", "version": version,
                          "release": f"fw-bbc-microbit-{version}", "abi": 1, "requires": ["v2"],
                          "images": [{"name": "v2", "url": f"firmware/{version}/spotpear.hex", "size": len(hexdata),
                                      "sha256": hashlib.sha256(hexdata).hexdigest(), "usbBoardIds": ["9903"]}]}]}}))
    return board, folder


def test_an_alternative_is_released_with_its_header_bundle(tmp_path, capsys):
    board, folder = staged_alternative(tmp_path)
    rc = release.main(["--board-dir", str(board), "--repo", "Org/repo", "--alternative", "spotpear",
                       "--work-dir", str(tmp_path / "o"), "--dry-run"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "gh release create fw-bbc-microbit-2.1.2_spotpear2 --repo Org/repo" in out
    listed = [line.strip() for line in out.splitlines()[1:]]
    assert [os.path.basename(p) for p in listed] == [
        "spotpear.hex", "firmware.json", "README.md", "spotpear-microbit-abi1.headers.tar.gz", "SHA256SUMS",
        "LICENSE-CODAL.txt"]
    sums = (tmp_path / "o" / "SHA256SUMS").read_text()
    assert "spotpear-microbit-abi1.headers.tar.gz" in sums and "spotpear.hex" in sums


def test_an_alternative_needs_its_entry_and_a_matching_bundle(tmp_path, capsys):
    board, _ = staged_alternative(tmp_path, headers_ok=False)
    args = ["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o"), "--dry-run"]
    assert release.main(args + ["--alternative", "other"]) == 1
    assert "no firmware.alternatives entry other" in capsys.readouterr().err
    assert release.main(args + ["--alternative", "spotpear"]) == 1
    assert "does not match the sha256 in firmware.json" in capsys.readouterr().err
    assert release.main(args + ["--alternative", "spotpear", "--git-dir", str(tmp_path)]) == 1
    assert "--git-dir is for the board's own firmware" in capsys.readouterr().err


def test_publishing_an_alternative_names_it_in_the_notes(tmp_path, monkeypatch):
    board, _ = staged_alternative(tmp_path)
    calls = []

    def fake_run(argv, **kwargs):
        calls.append(argv)

        class R:
            returncode = 1 if argv[:3] == ["gh", "release", "view"] else 0
        return R()
    monkeypatch.setattr(release.subprocess, "run", fake_run)
    assert release.main(["--board-dir", str(board), "--repo", "O/r", "--alternative", "spotpear",
                         "--work-dir", str(tmp_path / "o")]) == 0
    create = next(c for c in calls if c[:3] == ["gh", "release", "create"])
    notes = create[create.index("--notes") + 1]
    assert "SpotPear micro:bit firmware 2.1.2_spotpear2 (SpotPear ABI 1)" in notes
    assert "not an official build" in notes


def test_an_esp32_board_is_released_with_its_header_bundle(tmp_path, capsys, monkeypatch):
    board, lic = staged_board(tmp_path)
    folder = board / "firmware" / "abc1234567"
    bundle = b"bundle"
    (folder / "spotpear-esp32c3-abi1.headers.tar.gz").write_bytes(bundle)
    (folder / "firmware.json").write_text(json.dumps({"headers": {
        "file": "spotpear-esp32c3-abi1.headers.tar.gz", "size": len(bundle),
        "sha256": hashlib.sha256(bundle).hexdigest()}}))
    args = ["--board-dir", str(board), "--repo", "Org/repo", "--license", f"MicroPython={lic}",
            "--work-dir", str(tmp_path / "o")]
    assert release.main(args + ["--dry-run"]) == 0
    listed = [os.path.basename(line.strip()) for line in capsys.readouterr().out.splitlines()[1:]]
    assert listed == ["bootloader.bin", "micropython.bin", "firmware.json", "spotpear-esp32c3-abi1.headers.tar.gz",
                      "SHA256SUMS", "LICENSE-MicroPython.txt"]
    sums = (tmp_path / "o" / "SHA256SUMS").read_text()
    assert f"{hashlib.sha256(bundle).hexdigest()}  spotpear-esp32c3-abi1.headers.tar.gz" in sums
    calls = []

    def fake_run(argv, **kwargs):
        calls.append(argv)

        class R:
            returncode = 1 if argv[:3] == ["gh", "release", "view"] else 0
        return R()
    monkeypatch.setattr(release.subprocess, "run", fake_run)
    assert release.main(args) == 0
    create = next(c for c in calls if c[:3] == ["gh", "release", "create"])
    assert "spotpear-esp32c3-abi1.headers.tar.gz is the header bundle" in create[create.index("--notes") + 1]


def test_an_esp32_header_bundle_must_match_firmware_json(tmp_path, capsys):
    board, _ = staged_board(tmp_path)
    folder = board / "firmware" / "abc1234567"
    (folder / "firmware.json").write_text(json.dumps({"headers": {
        "file": "spotpear-esp32c3-abi1.headers.tar.gz", "size": 6, "sha256": hashlib.sha256(b"bundle").hexdigest()}}))
    args = ["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o"), "--dry-run"]
    assert release.main(args) == 1
    assert "build the header bundle first" in capsys.readouterr().err
    (folder / "spotpear-esp32c3-abi1.headers.tar.gz").write_bytes(b"other")
    assert release.main(args) == 1
    assert "does not match the sha256 in firmware.json" in capsys.readouterr().err
