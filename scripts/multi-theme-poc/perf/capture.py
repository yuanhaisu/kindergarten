"""Local LEM-AL00 timing build probe. Never persist screens or adb diagnostics."""
import argparse
from breakdown import STAGES, check_mode, validate
from contextlib import contextmanager
import hashlib
from integrity import build_record, evidence, controls, validate_session, validate_battery, check_runtime
from preview import read_reference, separate_reference
import io
import json
import os
import re
import subprocess
import time
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[3]
SIZE = (1136, 2690)
COMPONENT = rb"com\.tencent\.mm/(?:com\.tencent\.mm)?\.plugin\.appbrand\.ui\.AppBrandUI"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def batch_id(value):
    check(re.fullmatch(r"b?[1-9][0-9]{0,2}", value), "expected b1..b255")
    num = int(value.lstrip("b"))
    check(num <= 255, "invalid batch")
    return num


def output_path(path):
    target = Path(path).resolve()
    root = ROOT / "_verify"
    check(root.resolve() == root and root in target.parents, "outside _verify")
    target.mkdir(parents=True, exist_ok=False)
    return target


def decode(im, batch, seq, start=1):
    check(im.size == SIZE, "unexpected screen geometry")
    pixels = im.convert("RGB").load()
    page = 1 + (seq - start) % 2
    for j, x in enumerate((94, 359, 625, 896), 1):
        expected = (207, 217, 197) if page == j else (255, 255, 255)
        check(all(abs(a-b) < 6 for a, b in zip(pixels[x, 2490], expected)), "tab mismatch")

    xs = [(2*i+1)*im.width // 128 for i in range(64)]

    def line(y):
        word = 0
        for x in xs:
            r, g, b = pixels[x, y]
            if b < 215 or min(r, g) > 40 or max(r, g) < 215:
                return None
            word = (word << 1) | (r > g)
        return word

    magic_ids = (0xA7, 0xB8, 0xC1, 0xC2, 0xC3, 0xC4)
    extra = (0xD1, 0xD2) if page == 1 else (0xD2,)
    rows = {}
    for y in range(1420):
        word = line(y)
        if word is not None and word >> 56 in magic_ids + (0xD1, 0xD2):
            rows.setdefault(word, []).append(y)
    runtime = len(rows) == (4 if page == 1 else 7)
    if runtime:
        magic_ids = magic_ids[:2 if page == 1 else 6] + extra
    check(runtime or len(rows) == 2 or (page == 2 and len(rows) == 6), "missing, noisy or duplicate strip")
    # 12 CSS px for legacy rows, 6 for expanded growth rows on this device.
    # Reject a truncated six-row strip even if decoded under a legacy binding.
    if len(rows) == 2 and page == 2:
        check(min(map(len, rows.values())) >= 25, "short legacy growth strip")
    words = list(rows)
    a, b = words[:2]
    top, bottom = rows[a], rows[b]
    previous = None
    for (word, ys), magic in zip(rows.items(), magic_ids):
        check(word >> 32 == (magic << 24 | batch << 16 | seq << 8 | page),
              "batch, sequence or page mismatch")
        check(len(ys) >= 5 and ys[-1]-ys[0]+1 == len(ys), "broken strip")
        if previous is not None:
            check(0 < ys[0]-previous <= 12, "separated timing strips")
        previous = ys[-1]
    check(top[0] <= 1200 and bottom[-1]-top[0] < 150 and previous-top[0] < 210,
          "strip outside sample area")
    show, render = (a >> 16) & 65535, a & 65535
    data, tap = (b >> 16) & 65535, b & 65535
    check(data <= render < 65535, "invalid render timing")
    if seq == start:
        check(tap == 65535 and (start > 1 or show != 65535), "not initial launch")
    else:
        check(render <= tap < 65535, "missing or invalid tab tap")
    row = dict(y=top[0], batch=batch, seq=seq, page=page, render_ms=render,
               data_ms=data, show_ms=None if show == 65535 else show,
               tap_ms=None if tap == 65535 else tap)
    if runtime:
        row["shape"] = words[-1] & 0xffffffff
        if page == 1:
            row["sdk"] = words[-2] & 0xffffffff
        words = words[:-len(extra)]
    if len(words) == 6:
        values = [(word >> shift) & 65535 for word in words[2:] for shift in (16, 0)]
        row["stages"] = dict(zip(STAGES, values))
        validate(row)
    return row


class Probe:
    def __init__(self, serial, window_id="01"):
        check(bool(serial.strip()), "device required")
        check(window_id in ("00", "01"), "unsupported window")
        self.window_id = window_id
        self.component = COMPONENT + window_id.encode("ascii")
        self.expected_focus = re.compile(rb"mCurrentFocus=Window\{[0-9a-fA-F]+ u0 " + self.component + rb"\}")
        self.serial = serial
        self.focus = None
        self.written = {}

    @contextmanager
    def record(self, path):
        # Hash the exact bytes we emit, including Windows line endings, without reopening the file.
        digest = hashlib.sha256()
        ending = os.linesep if path.suffix == ".jsonl" else ""
        with path.open("xb") as stream:
            def write(value):
                data = (json.dumps(value) + ending).encode("utf8")
                stream.write(data)
                stream.flush()
                digest.update(data)
            yield write
        self.written[path.name] = digest.hexdigest()

    def adb(self, *args):
        result = subprocess.run(["adb", "-s", self.serial, *args],
                                capture_output=True, timeout=12)
        check(result.returncode == 0, "adb failed")
        return result.stdout

    def guard(self):
        model = self.adb("shell", "getprop", "ro.product.model").strip()
        check(model == b"LEM-AL00", "unexpected device")
        lines = [s.strip() for s in self.adb("shell", "dumpsys", "window").splitlines()
                 if b"mCurrentFocus=" in s and s.strip() != b"mCurrentFocus=null"]
        check(len(lines) == 1 and self.expected_focus.fullmatch(lines[0]), "unexpected focused window")
        if self.focus is None:
            self.focus = lines[0]
        check(self.focus == lines[0], "window changed")

    def metadata(self):
        self.guard()
        release = self.adb("shell", "getprop", "ro.build.version.release").strip()
        package = self.adb("shell", "dumpsys", "package", "com.tencent.mm")
        version = re.search(rb"\bversionName=([0-9.]+)\s", package)
        check(version and re.fullmatch(rb"[0-9.]+", release), "unknown OS or WeChat version")
        return dict(model="LEM-AL00", android=release.decode(), wechat=version[1].decode(),
                    screen="1136x2690")

    def read(self, batch, seq):
        self.guard()
        raw = self.adb("exec-out", "screencap", "-p")
        self.guard()
        with Image.open(io.BytesIO(raw)) as im:
            return decode(im, batch, seq, self.start)

    def host_pid(self):
        self.guard()
        current = self.adb("shell", "pidof", "com.tencent.mm:appbrand0").strip()
        check(re.fullmatch(rb"[1-9]\d*", current), "missing host")
        activities = self.adb("shell", "dumpsys", "activity", "activities")
        active = [s.strip() for s in activities.splitlines() if b"mResumedActivity:" in s]
        component = self.component
        match = len(active) == 1 and re.match(
            rb"mResumedActivity:\s+ActivityRecord\{([0-9a-fA-F]+) u0 " + component + rb"\s", active[0])
        check(match, "unexpected resumed activity")
        token = match[1]
        if not hasattr(self, "activity_token"):
            self.activity_token = token
        check(token == self.activity_token, "resumed activity changed")
        top = self.adb("shell", "dumpsys", "activity", "top")
        lines = [s.strip() for s in top.splitlines()
                 if re.match(rb"ACTIVITY " + component + rb"\s", s.strip())]
        check(len(lines) == 1 and lines[0].split()[2:3] == [token], "unexpected top activity")
        check(re.findall(rb"\bpid=(\d+)\b", lines[0]) == [current], "foreground host mismatch")
        self.guard()
        return int(current)

    def pss(self, output, pid=None):
        with self.record(output) as write:
            for i in range(20):
                current = self.host_pid()
                if pid is None:
                    pid = current
                check(pid == current, "host restarted")
                info = self.adb("shell", "dumpsys", "meminfo", str(pid))
                value = re.search(rb"TOTAL PSS:\s+(\d+)", info)
                check(b"[com.tencent.mm:appbrand0]" in info and value and int(value[1]) > 0,
                      "unexpected host sample")
                check(self.host_pid() == pid, "host changed during sample")
                write(dict(t=time.time(), pid=pid, pssKiB=int(value[1])))
                if i < 19:
                    time.sleep(1.5)
        return pid

    def battery(self):
        raw = self.adb("shell", "dumpsys", "battery")
        check(b"UPDATES STOPPED" not in raw.upper(), "battery updates disabled")
        sample = {}
        for field in ("level", "temperature", "status", "scale"):
            values = re.findall(rb"(?m)^[ \t]*" + field.encode() + rb":[ \t]*(-?\d+)[ \t]*\r?$", raw)
            check(len(values) == 1, "missing or ambiguous battery field")
            sample[field] = int(values[0])
        check(sample.pop("scale") == 100, "unexpected battery scale")
        validate_battery(sample)
        return sample

    def run(self, out, batch, pss=False, start=1, growth_breakdown=False, preview_ref=None):
        series = preview_ref is not None
        seen = {}
        def checked_read(seq):
            row = self.read(batch, seq)
            check_mode(row, growth_breakdown)
            check_runtime(row, seen, series)
            return row

        check(1 <= start <= 233, "invalid initial sequence")
        if series:
            separate_reference(preview_ref, out)
            binding = json.loads((out/"binding.json").read_text(encoding="utf8"))
            check(start == 1 and growth_breakdown and binding["batch"] == batch, "unexpected series mode")
            preview = read_reference(preview_ref, binding)
        self.start = start
        metadata = self.metadata()
        pid = self.host_pid()
        done = dict(batch=batch, pss=pss)
        if series:
            before = self.battery()
            started = time.time_ns() // 1_000_000
            check(preview["issuedMs"] <= started, "late preview reference")
            done.update(preview=preview, window=self.window_id)
        last = checked_read(start)
        check(self.host_pid() == pid, "host changed during first frame")
        for filename, value in (("device.json", metadata), ("initial.json", last)):
            with self.record(out / filename) as write:
                write(value)
        if pss:
            self.pss(out / "home1.jsonl", pid)
        with self.record(out / "tabs.jsonl") as write:
            for seq in range(start+1, start+23):
                check(checked_read(seq-1) == last, "unexpected pre-tap state")
                check(self.host_pid() == pid, "host changed before tap")
                self.guard()
                self.adb("shell", "input", "tap", "438" if (seq-start) % 2 else "177", "2482")
                time.sleep(2)
                last = checked_read(seq)
                check(self.host_pid() == pid, "host changed after tap")
                write(dict(**last, attempt=1))
        if pss:
            self.pss(out / "home2.jsonl", pid)
            check(checked_read(start+22) == last, "final sample changed")
        if series:
            done["session"] = dict(startedMs=started, endedMs=time.time_ns() // 1_000_000,
                                   pid=pid, before=before, after=self.battery())
            validate_session(done["session"])
            check(preview == read_reference(preview_ref, binding), "preview reference changed")
        check(self.host_pid() == pid, "host changed before sealing")
        with self.record(out / "complete.json") as write:
            write(done)
        return done


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--batch", required=True, type=batch_id)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--context", type=Path)
    mode.add_argument("--observe", action="store_true",
                      help="Uncontrolled smoke test, never eligible for paired comparison")
    parser.add_argument("--out", required=True)
    parser.add_argument("--pss", action="store_true", help="20 host PSS samples before/after in timing build")
    parser.add_argument("--resume-seq", type=int, choices=range(2,234), metavar="N")
    parser.add_argument("--series", action="store_true", help="Record controlled session boundaries")
    parser.add_argument("--preview-ref", type=Path, help="Separate preview reference directory for --series")
    parser.add_argument("--window", choices=("00", "01"), default="01", help="Exact AppBrandUI suffix")
    args = parser.parse_args()
    if args.series != (args.preview_ref is not None):
        parser.error("--series and --preview-ref must be used together")
    if args.series and args.observe:
        parser.error("series requires --context")
    if args.resume_seq and not args.observe:
        parser.error("resumed sessions require --observe")
    try:
        binding = build_record(ROOT, args.batch)
        growth = binding.get("growthBreakdown", False)
        check(type(growth) is bool, "invalid growthBreakdown flag")
        check(binding.get("runtimeControls", False) is args.series, "runtime package requires --series")
        if args.series:
            check(growth, "series requires growth breakdown")
        if args.observe:
            context = {"observationOnly": True}
            if args.resume_seq:
                context["resumeSeq"] = args.resume_seq
        else:
            context = json.loads(args.context.read_text(encoding="utf-8-sig"))
            if args.series:
                check("baseLibrary" not in context, "SDK measured by runtime")
                context["baseLibrary"] = "from-strip"
            controls(context)
        out = output_path(args.out)
        probe = Probe(args.serial, args.window)
        for name, obj in (("binding.json", binding), ("context.json", context)):
            with probe.record(out / name) as write:
                write(obj)
        done = probe.run(out, args.batch, args.pss, args.resume_seq or 1, growth, args.preview_ref)
        check(binding == build_record(ROOT, args.batch), "binding changed")
        if args.series:
            separate_reference(args.preview_ref, out)
            check(done["window"] == args.window and
                  done["preview"] == read_reference(args.preview_ref, binding), "preview binding changed")
        digest = evidence(out, args.pss, expected=probe.written)
        with (out / "seal.txt").open("x") as stream:
            stream.write(digest)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, AttributeError) as exc:
        # Subprocess exceptions can include the full command and device serial.
        reason = str(exc) if type(exc) is ValueError else type(exc).__name__
        raise SystemExit("Capture aborted; discard partial run: " + reason) from None


if __name__ == "__main__":
    main()
