"""``python -m spotpear_ble_serial <cmd>``: scan, info, loopback, reset, repl, mock, gen-check."""
from __future__ import annotations

import argparse
import asyncio
import inspect
import logging
import os
import subprocess
import sys
from pathlib import Path
from typing import Any, Optional

from . import profile as P
from .central import BleSerialCentral, ScanResult
from .profile import Feature, LineStatus, Status

HERE = Path(__file__).resolve().parent
GEN_PROFILE = HERE.parent / "gen_profile.py"


def _fmt_features(features: int) -> str:
    return "|".join(n for n, f in Feature.__members__.items() if features & int(f)) or "-"


async def _pick(central: BleSerialCentral, address: Optional[str], timeout: float) -> Any:
    if address:
        return address
    devs = await central.scan(timeout)
    if not devs:
        raise SystemExit("no SpotPear device found")
    print(f"using {devs[0]}")
    return devs[0].device or devs[0].address


async def _connected(args: argparse.Namespace, *, do_open: bool = True) -> BleSerialCentral:
    central = BleSerialCentral()
    dev = await _pick(central, args.address, args.scan_timeout)
    transport = await central.connect(dev)
    print(f"connected ({transport})")
    if do_open:
        info = await central.open(baud=args.baud)
        print(f"open: max_payload={info.max_payload} features={_fmt_features(info.features)}")
    return central


async def cmd_scan(args: argparse.Namespace) -> int:
    devs = await BleSerialCentral().scan(args.timeout, all_devices=args.all)
    if not devs:
        print("nothing found")
        return 1
    for d in devs:
        print(d)
    return 0


async def cmd_info(args: argparse.Namespace) -> int:
    c = await _connected(args)
    try:
        info = c.info
        assert info is not None
        print(f"transport        {c.transport}")
        print(f"protocol_version {info.protocol_version}")
        print(f"mode             {info.mode_name}")
        print(f"max_payload      {info.max_payload}")
        print(f"features         0x{info.features:04x} {_fmt_features(info.features)}")
        print(f"rx/tx buffer     {info.rx_buffer}/{info.tx_buffer}")
        print(f"firmware         {info.fw_version}")
        print(f"board            {info.board_id} {info.board_name}")
        if c.transport == "v1":
            sig = await c.get_signals()
            print(f"line status      {', '.join(k for k, v in sig.items() if v) or '-'}")
            print(f"status           {Status(int(await c.read_status()))!r}")
            print(f"line coding      {c.line_coding}")
    finally:
        await c.close()
    return 0


async def cmd_loopback(args: argparse.Namespace) -> int:
    c = await _connected(args)
    try:
        r = await c.loopback_test(args.bytes, chunk=args.chunk, timeout=args.timeout)
        print(r)
        return 0 if r.ok else 2
    finally:
        await c.close()


async def cmd_reset(args: argparse.Namespace) -> int:
    c = await _connected(args)
    try:
        if args.kind == "classic":
            await c.reset_classic()
        elif args.kind == "hard":
            await c.hard_reset()
        else:
            await c.enter_bootloader_cmd()
        data = await c.read(timeout=args.wait)
        if data:
            sys.stdout.write(data.decode(errors="replace"))
            sys.stdout.flush()
            print()
        else:
            print("(no output within %.1f s)" % args.wait)
    finally:
        await c.close()
    return 0


async def cmd_repl(args: argparse.Namespace) -> int:
    c = await _connected(args)
    print("interactive terminal; Ctrl-] to quit")
    loop = asyncio.get_running_loop()
    quit_event = asyncio.Event()
    fd = sys.stdin.fileno()
    old_attrs = None
    try:
        import termios
        import tty
        old_attrs = termios.tcgetattr(fd)
        tty.setcbreak(fd)
    except Exception:  # noqa: BLE001 - not a tty
        pass

    def on_stdin() -> None:
        data = os.read(fd, 1024)
        if not data or b"\x1d" in data:
            quit_event.set()
            return
        asyncio.ensure_future(c.write(data))

    loop.add_reader(fd, on_stdin)

    async def pump() -> None:
        async for chunk in c:
            sys.stdout.buffer.write(chunk)
            sys.stdout.flush()

    ptask = asyncio.ensure_future(pump())
    try:
        await quit_event.wait()
    finally:
        loop.remove_reader(fd)
        ptask.cancel()
        if old_attrs is not None:
            import termios
            termios.tcsetattr(fd, termios.TCSADRAIN, old_attrs)
        await c.close()
    print()
    return 0


async def cmd_mock(args: argparse.Namespace) -> int:
    from .mock_peripheral import run_mock
    await run_mock(target=args.target, name=args.name, adapter=args.adapter)
    return 0


def cmd_gen_check(_args: argparse.Namespace) -> int:
    return subprocess.call([sys.executable, str(GEN_PROFILE), "--check"])


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="python -m spotpear_ble_serial",
                                 description="SpotPear BLE Serial v1 host tools (bleak central, mock bridge)")
    ap.add_argument("-v", "--verbose", action="store_true", help="debug logging")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def conn_args(p: argparse.ArgumentParser) -> None:
        p.add_argument("-a", "--address", help="BLE address (default: first SpotPear device found)")
        p.add_argument("--scan-timeout", type=float, default=5.0)
        p.add_argument("--baud", type=int, default=P.PROFILE["characteristics"]["LINE_CODING"]["default"]["baud"])

    p = sub.add_parser("scan", help="list SpotPear devices (v1 service UUID or name prefix)")
    p.add_argument("-t", "--timeout", type=float, default=5.0)
    p.add_argument("--all", action="store_true", help="list every device seen")
    p.set_defaults(fn=cmd_scan)

    p = sub.add_parser("info", help="connect, open and print INFO / signals")
    conn_args(p)
    p.set_defaults(fn=cmd_info)

    p = sub.add_parser("loopback", help="1 MB loopback with credits (target must echo)")
    conn_args(p)
    p.add_argument("--bytes", type=int, default=1 << 20)
    p.add_argument("--chunk", type=int, default=None)
    p.add_argument("--timeout", type=float, default=120.0)
    p.set_defaults(fn=cmd_loopback)

    p = sub.add_parser("reset", help="run a reset sequence from profile.json")
    p.add_argument("kind", choices=["classic", "hard", "bootloader"])
    p.add_argument("--wait", type=float, default=2.0, help="seconds to wait for target output afterwards")
    conn_args(p)
    p.set_defaults(fn=cmd_reset)

    p = sub.add_parser("repl", help="interactive terminal (Ctrl-] quits)")
    conn_args(p)
    p.set_defaults(fn=cmd_repl)

    p = sub.add_parser("mock", help="publish a mock bridge with bless (Linux BlueZ)")
    p.add_argument("--target", choices=["loopback", "micropython"], default="loopback")
    p.add_argument("--name", default=None)
    p.add_argument("--adapter", default=None, help="BlueZ adapter (hci0)")
    p.set_defaults(fn=cmd_mock)

    p = sub.add_parser("gen-check", help="run gen_profile.py --check")
    p.set_defaults(fn=cmd_gen_check)
    return ap


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(levelname)s %(name)s: %(message)s")
    if args.cmd == "mock" and args.name is None:
        from .mock_peripheral import DEFAULT_MOCK_NAME
        args.name = DEFAULT_MOCK_NAME
    fn = args.fn
    if inspect.iscoroutinefunction(fn):
        try:
            return asyncio.run(fn(args))
        except KeyboardInterrupt:
            return 130
        except Exception as e:  # noqa: BLE001 - BleakError / SerialError / OSError: one line, no traceback
            if args.verbose:
                raise
            print(f"error: {e}", file=sys.stderr)
            return 1
    return fn(args)


if __name__ == "__main__":
    sys.exit(main())
