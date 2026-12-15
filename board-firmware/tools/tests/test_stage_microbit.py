"""tools/stage_microbit.py: the official micro:bit MicroPython builds, checked and staged with their provenance."""
import hashlib
import json

import release
import stage_microbit

V1, V2, LIC1, LIC2 = b":v1 hex\n", b":v2 hex, longer\n", b"MIT one", b"MIT two"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def setup(tmp_path, v2_sha=None):
    sources = {"board": "bbc-microbit", "version": "1.1.1_2.1.2", "universal": {"file": "universal.hex"}, "images": [
        {"name": "v1", "for": "V1", "micropython": "1.1.1", "file": "v1.hex", "url": "https://up/one/x/v1.hex",
         "page": "https://up/one/releases/tag/v1.1.1", "published": "2022-11-10", "size": len(V1), "sha256": sha(V1),
         "usbBoardIds": ["9900", "9901"], "universalBoardId": "0x9900",
         "license": {"name": "MIT", "holder": "One", "file": "LICENSE-V1.txt", "url": "https://up/one/LICENSE",
                     "sha256": sha(LIC1)}},
        {"name": "v2", "for": "V2", "micropython": "2.1.2", "file": "v2.hex", "url": "https://up/two/x/v2.hex",
         "page": "https://up/two/releases/tag/v2.1.2", "published": "2023-10-30", "size": len(V2),
         "sha256": v2_sha or sha(V2), "usbBoardIds": ["9903"], "universalBoardId": "0x9903",
         "license": {"name": "MIT", "holder": "Two", "file": "LICENSE-V2.txt", "url": "https://up/two/LICENSE",
                     "sha256": sha(LIC2)}}]}
    (tmp_path / "sources.json").write_text(json.dumps(sources))
    board = tmp_path / "board"
    board.mkdir()
    (board / "manifest.json").write_text(json.dumps(
        {"id": "bbc-microbit", "connection": {"transport": "serial"}, "blocks": "blocks.json"}))
    web = {"https://up/one/x/v1.hex": V1, "https://up/two/x/v2.hex": V2,
           "https://up/one/LICENSE": LIC1, "https://up/two/LICENSE": LIC2}
    made = []

    def universal(out, parts):
        made.append(parts)
        with open(out, "wb") as f:
            f.write(b"UNIVERSAL")
        return "9.9.9"
    argv = ["--sources", str(tmp_path / "sources.json"), "--board-dir", str(board)]
    return board, argv, web.__getitem__, universal, made


def test_stages_the_official_files_with_where_they_came_from(tmp_path):
    board, argv, fetch, universal, made = setup(tmp_path)
    assert stage_microbit.main(argv, fetch=fetch, universal_maker=universal) == 0
    folder = board / "firmware" / "1.1.1_2.1.2"
    assert (folder / "v1.hex").read_bytes() == V1 and (folder / "v2.hex").read_bytes() == V2
    assert (folder / "LICENSE-V1.txt").read_bytes() == LIC1
    assert [board_id for board_id, _ in made[0]] == ["0x9900", "0x9903"]

    manifest = json.loads((board / "manifest.json").read_text())
    assert list(manifest) == ["id", "connection", "firmware", "blocks"]
    firmware = manifest["firmware"]
    assert firmware["flasher"] == "daplink" and firmware["release"] == "fw-bbc-microbit-1.1.1_2.1.2"
    assert firmware["images"][1] == {"name": "v2", "url": "firmware/1.1.1_2.1.2/v2.hex", "size": len(V2),
                                     "sha256": sha(V2), "usbBoardIds": ["9903"]}
    assert firmware["universal"] == {"url": "firmware/1.1.1_2.1.2/universal.hex", "size": 9,
                                     "sha256": sha(b"UNIVERSAL")}

    readme = (folder / "README.md").read_text()
    for said in ("official MicroPython builds for the BBC micro:bit, unchanged", "https://up/one/releases/tag/v1.1.1",
                 sha(V1), sha(V2), "2023-10-30", "`@microbit/microbit-universal-hex` 9.9.9", sha(b"UNIVERSAL"),
                 "LICENSE-V2.txt", "© Two"):
        assert said in readme
    described = json.loads((folder / "firmware.json").read_text())
    assert described["images"][0]["url"] == "https://up/one/x/v1.hex"

    # staging again changes nothing
    before = (board / "manifest.json").read_text()
    assert stage_microbit.main(argv, fetch=fetch, universal_maker=universal) == 0
    assert (board / "manifest.json").read_text() == before


def test_a_file_that_is_not_the_named_one_is_refused(tmp_path, capsys):
    board, argv, fetch, universal, made = setup(tmp_path, v2_sha="0" * 64)
    assert stage_microbit.main(argv, fetch=fetch, universal_maker=universal) == 1
    assert "v2.hex is not the file sources.json names" in capsys.readouterr().err
    assert made == [] and "firmware" not in json.loads((board / "manifest.json").read_text())


def test_files_already_downloaded_are_taken_and_checked(tmp_path):
    board, argv, fetch, universal, _ = setup(tmp_path)
    have = tmp_path / "have"
    have.mkdir()
    (have / "v1.hex").write_bytes(V1)
    asked = []

    def counting(url):
        asked.append(url)
        return fetch(url)
    assert stage_microbit.main(argv + ["--from-dir", str(have)], fetch=counting, universal_maker=universal) == 0
    assert "https://up/one/x/v1.hex" not in asked and "https://up/two/x/v2.hex" in asked


def test_the_staged_folder_is_what_the_release_carries(tmp_path, capsys):
    board, argv, fetch, universal, _ = setup(tmp_path)
    stage_microbit.main(argv, fetch=fetch, universal_maker=universal)
    capsys.readouterr()
    assert release.main(["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o"),
                         "--dry-run"]) == 0
    out = capsys.readouterr().out
    assert "gh release create fw-bbc-microbit-1.1.1_2.1.2 --repo O/r" in out
    for name in ("v1.hex", "v2.hex", "universal.hex", "firmware.json", "README.md", "SHA256SUMS", "LICENSE-V1.txt",
                 "LICENSE-V2.txt"):
        assert name in out
    sums = (tmp_path / "o" / "SHA256SUMS").read_text()
    assert f"{sha(b'UNIVERSAL')}  universal.hex" in sums and "README.md" in sums
    (board / "firmware" / "1.1.1_2.1.2" / "universal.hex").write_bytes(b"changed")
    assert release.main(["--board-dir", str(board), "--repo", "O/r", "--work-dir", str(tmp_path / "o"),
                         "--dry-run"]) == 1
