"""Offline only: no phone, no command execution, no images on disk."""
import json
from itertools import count
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture as c
from breakdown import STAGES, check_mode, validate
from preview import register
from report import replay


def frame(seq=1, batch=82, data=101, render=116, page=None, start=1, stages=(), runtime=False):
    im = Image.new("RGB", c.SIZE, "white")
    im.putpixel(((94, 359)[(seq-start) % 2], 2490), (207, 217, 197))
    height = 18 if stages else 36
    lines = [(306, 167, 77 if seq == 1 else 65535, render),
             (306+height, 184, data, 65535 if seq == start else 173)]
    lines.extend((344 + i*20, 0xC1 + i, a, b)
                 for i, (a, b) in enumerate(zip(stages[::2], stages[1::2])))
    if runtime:
        if not stages:
            lines.append((378, 0xD1, 0x0304, 1))
        lines.append((424 if stages else 414, 0xD2, 0, 42))
        height = 15 if stages else 24
        lines = [(306 + i*height, *line[1:]) for i, line in enumerate(lines)]
    for y, magic, a, b in lines:
        raw = bytes([magic, batch, seq, page or 1+(seq-start) % 2, a >> 8, a & 255, b >> 8, b & 255])
        for i in range(64):
            bit = raw[i // 8] & (128 >> (i % 8))
            im.paste("#ff00ff" if bit else "#00ffff",
                     (i*im.width//64, y, (i+1)*im.width//64, y+height))
    return im


STAMPS = (0, 36, 37, 96, 82, 98, 105, 111)


def prepare(tmp):
    out, ref = Path(tmp)/"run", Path(tmp)/"preview"
    out.mkdir()
    ref.mkdir()
    binding = dict(batch=84, growthBreakdown=True, runtimeControls=True, build="1"*64,
                   protocol=1, input="2"*64, lock="3"*64, sha="4"*40, node="24", compiler="5")
    (out/"binding.json").write_text(json.dumps(binding))
    (ref/"info.json").write_text('{"size":{"total":1234,"packages":[{"name":"TOTAL","size":1234}]}}')
    return out, ref, register(ref, binding)


class Fake(c.Probe):
    def __init__(self, device_batch=82, runtime=False, window_id="01"):
        self.runtime=runtime
        super().__init__("dummy-serial", window_id)
        self.window = b"mCurrentFocus=Window{abc u0 com.tencent.mm/.plugin.appbrand.ui.AppBrandUI01}"
        self.device_batch = device_batch; self.taps = []
        self.resumed = b"mResumedActivity: ActivityRecord{abc u0 com.tencent.mm/.plugin.appbrand.ui.AppBrandUI01 t123}"
        self.pid = b"123"
        self.top = b"  ACTIVITY com.tencent.mm/.plugin.appbrand.ui.AppBrandUI01 abc pid=123"
        self.model = b"LEM-AL00"

    def show(self, suffix):
        for attr in ("window", "resumed", "top"):
            setattr(self, attr, getattr(self, attr).replace(b"AppBrandUI01", b"AppBrandUI" + suffix))

    def adb(self, *args):
        if args[1] == "input":
            self.taps.append(args[-2:])
            return b""
        if args[1] == "pidof":
            return self.pid
        return {
            "battery": b"  status: 2\r\n  level: 54\n  temperature: 280\n  scale: 100",
            "window": self.window,
            "activity": self.resumed if args[-1] == "activities" else self.top,
            "meminfo": b"[com.tencent.mm:appbrand0] TOTAL PSS: 600000",
            "package": b"versionName=8.0.0\n",
            "ro.build.version.release": b"12",
            "ro.product.model": self.model
        }[args[2]]

    def read(self, batch, seq):
        self.guard()
        stages = STAMPS if self.device_batch == 84 and (seq-self.start) % 2 else ()
        return c.decode(frame(seq, batch=self.device_batch, start=self.start, stages=stages, runtime=self.runtime),
                        batch, seq, self.start)


class Offline(unittest.TestCase):
    @patch("capture.time.sleep")
    def test_controlled_session(self, _sleep):
        with tempfile.TemporaryDirectory() as tmp:
            out, ref, record = prepare(tmp)
            p = Fake(84, runtime=True, window_id="00")
            p.show(b"00")
            p.run(out, 84, growth_breakdown=True, preview_ref=ref)
            done = json.loads((out/"complete.json").read_text())
            self.assertEqual(done["window"], "00")
            self.assertEqual(done["preview"], record)
            session = done["session"]
            self.assertEqual(session["before"], dict(level=54, status=2, temperature=280))
            self.assertEqual(session["pid"], 123)
            self.assertGreater(session["endedMs"], session["startedMs"])
            for bad in (dict(pid=True), dict(endedMs=session["startedMs"]),
                        dict(after=dict(session["before"], status=3))):
                with self.assertRaises(ValueError):
                    c.validate_session({**session, **bad})

    def test_runtime_protocol(self):
        seen = {}
        row = c.decode(frame(runtime=True), 82, 1)
        c.check_runtime(row, seen, True)
        self.assertEqual(seen, dict(home=42, sdk="3.4.1"))
        for changed in (dict(row, sdk=0), dict(row, shape=True), c.decode(frame(), 82, 1)):
            with self.assertRaises(ValueError):
                c.check_runtime(changed, seen, True)
        with self.assertRaises(ValueError):
            c.check_runtime(row, {}, False)

    def test_battery_guard(self):
        probe = Fake()
        data = probe.adb("shell", "dumpsys", "battery")
        for bad in (b"", data+b"\n"+data, b"UPDATES STOPPED\n"+data,
                    data.replace(b"100", b"50"), data.replace(b"54", b"101")):
            with patch.object(probe, "adb", return_value=bad), tempfile.TemporaryDirectory() as tmp:
                out, ref, _ = prepare(tmp)
                with self.assertRaises(ValueError):
                    probe.run(out, 84, growth_breakdown=True, preview_ref=ref)
                self.assertEqual(probe.taps, [])
                self.assertFalse((out/"complete.json").exists())

    @patch("capture.time.sleep")
    def test_reference_changed(self, _sleep):
        with tempfile.TemporaryDirectory() as tmp:
            out, ref, _ = prepare(tmp)
            p = Fake(84, runtime=True)
            (ref/"info.json").write_text('{"size":{"total":4567,"packages":[{"name":"TOTAL","size":4567}]}}')
            with self.assertRaisesRegex(ValueError, "preview info changed"):
                p.run(out, 84, growth_breakdown=True, preview_ref=ref)
            self.assertEqual(p.taps, [])
        with tempfile.TemporaryDirectory() as tmp:
            out, ref, record = prepare(tmp)
            p = Fake(84, runtime=True)
            with patch("capture.read_reference", side_effect=[record, dict(record, previewId="f"*32)]):
                with self.assertRaisesRegex(ValueError, "preview reference changed"):
                    p.run(out, 84, growth_breakdown=True, preview_ref=ref)
            self.assertFalse((out/"complete.json").exists())

    @patch("capture.time.sleep")
    def test_final_seal_rechecks_inputs(self, _sleep):
        source = Fake(84, runtime=True)
        source.start = 1
        samples = {seq: source.read(84, seq) for seq in range(1, 24)}
        cases = [(name, False) for name in ("context", "binding", "complete", "window", "info",
                                            "reference", "missing", "tabs", "newline", "initial", "device", None)]
        cases.extend([("home1", True), ("home2", True), (None, True)])
        for changed, pss in cases:
            with self.subTest(changed=changed, pss=pss), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp).resolve()
                base, ref, preview = prepare(root)
                binding = json.loads((base/"binding.json").read_text())
                ctx = root/"context.json"
                ctx.write_text(json.dumps(dict(network="wifi", fixture="test", deviceAlias="a", cache="warm")))
                out = root/"_verify"/"capture"
                argv = ["capture.py", "--serial", "dummy", "--batch", "84", "--series", "--window", "00",
                        "--preview-ref", str(ref), "--context", str(ctx), "--out", str(out)]
                if pss:
                    argv.append("--pss")

                probe = Fake(84, runtime=True, window_id="00")
                probe.show(b"00")
                clock = count(preview["issuedMs"] * 1_000_000, 10_000_000_000)
                pss_clock = count(preview["issuedMs"] / 1000 + 11, 0.1)

                def build(*args):
                    if (out/"complete.json").exists():
                        if changed in ("binding", "context", "complete"):
                            (out/(changed+".json")).write_text("{}")
                        elif changed == "window":
                            done = json.loads((out/"complete.json").read_text())
                            (out/"complete.json").write_text(json.dumps(dict(done, window="01")))
                        elif changed == "info":
                            (ref/"info.json").write_text((ref/"info.json").read_text() + " ")
                        elif changed == "reference":
                            (ref/"reference.json").write_text(json.dumps(dict(preview, previewId="a"*32)))
                        elif changed == "missing":
                            (out/"tabs.jsonl").unlink()
                        elif changed == "newline":
                            path = out/"tabs.jsonl"
                            path.write_bytes(path.read_bytes().rstrip(b"\r\n"))
                        elif changed in ("initial", "device"):
                            path = out/(changed+".json")
                            row = json.loads(path.read_text())
                            row.update({"show_ms": 78} if changed == "initial" else {"wechat": "8.0.1"})
                            path.write_text(json.dumps(row))
                        elif changed in ("tabs", "home1", "home2"):
                            # Another preview of the same build can have identical SDK and shapes.
                            path = out/(changed+".jsonl")
                            rows = [json.loads(line) for line in path.read_text().splitlines()]
                            self.assertEqual(len(rows), 22 if changed == "tabs" else 20)
                            rows[-1]["tap_ms" if changed == "tabs" else "pssKiB"] += 1
                            path.write_text("".join(json.dumps(row) + "\n" for row in rows))
                    return binding

                with (
                    patch.object(sys, "argv", argv), patch.object(c, "ROOT", root),
                    patch.object(c, "build_record", side_effect=build), patch.object(c, "Probe", return_value=probe),
                    patch.object(probe, "read", side_effect=lambda batch, seq: samples[seq]),
                    patch("capture.time.time_ns", side_effect=clock), patch("capture.time.time", side_effect=pss_clock),
                ):
                    if changed:
                        with self.assertRaises(SystemExit):
                            c.main()
                        self.assertTrue((out/"complete.json").exists())
                        self.assertFalse((out/"seal.txt").exists())
                    else:
                        c.main()
                        self.assertEqual((out/"seal.txt").read_text(), c.evidence(out, pss))
                        summary = replay(out, 84)
                        self.assertEqual(summary["preview"], preview)
                        self.assertEqual("pssKiB" in summary, pss)

    def test_growth_stages(self):
        for stamps in (STAMPS, (0, 1, 1, 5, 97, 101, 101, 116)):
            row = c.decode(frame(2, batch=84, stages=stamps), 84, 2)
            self.assertEqual(row["stages"], dict(zip(STAGES, stamps)))
            check_mode(row, True)
            self.assertRaises(ValueError, check_mode, row, False)
            self.assertRaises(ValueError, check_mode, row, 1)
            for key in STAGES:
                for bad in (-1, 65535, True, None, "0", 0.0):
                    self.assertRaises(ValueError, validate,
                                      dict(row, stages={**row["stages"], key: bad}))
            self.assertRaises(ValueError, validate, dict(row, stages={}))
            self.assertRaises(ValueError, validate, dict(row, stages={**row["stages"], "x": 0}))
        self.assertRaises(ValueError, check_mode, c.decode(frame(2), 82, 2), True)
        self.assertRaises(ValueError, c.decode, frame(stages=STAMPS), 82, 1)
        for n in (2, 4, 6):
            self.assertRaises(ValueError, c.decode, frame(2, stages=STAMPS[:n]), 82, 2)
        for i, value in enumerate((37, 38, 83, 99, 36, 102, 100, 117)):
            stamps = list(STAMPS)
            stamps[i] = value
            self.assertRaises(ValueError, c.decode, frame(2, stages=stamps), 82, 2)
        im = frame(2, batch=84, stages=STAMPS)
        im.paste(frame(2, batch=83, stages=STAMPS).crop((0,364,1136,382)), (0,364))
        self.assertRaises(ValueError, c.decode, im, 84, 2)

    @patch("capture.time.sleep", return_value=None)
    def test_stage_mode(self, _sleep):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            Fake(84).run(out, 84, start=2, growth_breakdown=True)
            rows = [json.loads(s) for s in (out/"tabs.jsonl").read_text().splitlines()]
            self.assertEqual(len(rows), 22)
            self.assertEqual([r["seq"] for r in rows if "stages" in r], list(range(3, 24, 2)))
        for batch, mode in ((84, False), (82, True)):
            with tempfile.TemporaryDirectory() as tmp:
                p = Fake(batch)
                self.assertRaises(ValueError, p.run, Path(tmp), batch, growth_breakdown=mode)
                self.assertEqual(len(p.taps), 1)
                self.assertFalse((Path(tmp)/"complete.json").exists())

    def test_truncated_extended_strip_is_not_legacy(self):
        im = frame(2, stages=STAMPS)
        im.paste("white", (0,344,1136,500))
        self.assertRaises(ValueError, c.decode, im, 82, 2)

    def test_resumed_sequence(self):
        im = frame(2, start=2)
        self.assertRaises(ValueError, c.decode, im, 82, 1)
        row = c.decode(im, 82, 2, 2)
        self.assertEqual((row["page"],row["tap_ms"],row["show_ms"]),(1,None,None))
        for seq in range(3,25):
            item = c.decode(frame(seq,start=2), 82, seq, 2)
            self.assertEqual(item["page"], 1+seq%2)

    def test_fields(self):
        self.assertEqual(c.decode(frame(),82,1),
                         dict(y=306,batch=82,seq=1,page=1,show_ms=77,render_ms=116,
                              data_ms=101,tap_ms=None))
        self.assertEqual(c.decode(frame(2),82,2)["tap_ms"],173)
        self.assertEqual(c.batch_id("b82"),82)
        for s in ("0","256","b-1"):
            self.assertRaises(ValueError,c.batch_id,s)

    def test_bad_frames(self):
        for opts in (dict(seq=3), dict(page=2), dict(batch=81), dict(data=117)):
            self.assertRaises(ValueError,c.decode,frame(**opts),82,1)
        self.assertRaises(ValueError,c.decode,frame(2,render=200),82,2)
        im = frame()
        im.paste("white",(0,342,im.width,378))
        self.assertRaises(ValueError,c.decode,im,82,1)
        im = frame()
        im.putpixel((625,2490),(207,217,197))
        self.assertRaises(ValueError,c.decode,im,82,1)

    def test_guard(self):
        p = Fake()
        p.guard()
        for bad in (p.window.replace(b"abc",b"def"), p.window.replace(b"AppBrandUI01",b"LauncherUI"),
                    p.window + b"\n" + p.window, b"mCurrentFocus=null"):
            p.window = bad
            self.assertRaises(ValueError,p.guard)
        p.model = b"unknown"
        self.assertRaises(ValueError,p.guard)

    def test_window_bound_to_resumed_and_top(self):
        for bad in ("", "0", "02", "00|01", ".*"):
            self.assertRaises(ValueError, Fake, window_id=bad)
        for attr in ("window", "resumed", "top"):
            p = Fake(window_id="00")
            p.show(b"00")
            self.assertEqual(p.host_pid(), 123)
            setattr(p, attr, getattr(p, attr).replace(b"AppBrandUI00", b"AppBrandUI01"))
            with self.assertRaises(ValueError):
                p.host_pid()
        p = Fake()
        p.host_pid()
        p.show(b"00")
        with self.assertRaises(ValueError):
            p.host_pid()

    def test_activity_identity(self):
        p = Fake()
        p.top += b"\n ACTIVITY other/.Page def pid=456"
        self.assertEqual(p.host_pid(),123)
        p.resumed = p.resumed.replace(b"abc", b"def")
        self.assertRaises(ValueError,p.host_pid)
        p = Fake()
        p.top = p.top.replace(b"abc", b"def")
        self.assertRaises(ValueError,p.host_pid)
        p.resumed += b"\n" + p.resumed
        self.assertRaises(ValueError,p.host_pid)

    def test_host_pid(self):
        p = Fake()
        top = p.top
        self.assertEqual(p.host_pid(),123)
        for bad in (top.replace(b"123",b"1234"), top.replace(b"AppBrandUI01",b"LauncherUI"),
                    top + b"\n" + top, b"", top.replace(b"pid=",b"ppid=")):
            p.top = bad
            self.assertRaises(ValueError,p.host_pid)

    @patch("capture.time.sleep",return_value=None)
    def test_incomplete(self,_sleep):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            p = Fake()
            def pid():
                return 124 if (out/"home2.jsonl").exists() else 123
            with patch.object(p,"host_pid",side_effect=pid):
                self.assertRaises(ValueError,p.run,out,82,True)
            self.assertEqual(len((out/"tabs.jsonl").read_text().splitlines()),22)
            self.assertFalse((out/"complete.json").exists())

    @patch("capture.time.sleep",return_value=None)
    def test_no_pss(self,_sleep):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            p = Fake()
            p.run(out,82)
            self.assertEqual(json.loads((out/"complete.json").read_text()),dict(batch=82,pss=False))
            self.assertFalse((out/"home1.jsonl").exists())

    @patch("capture.time.sleep",return_value=None)
    def test_pid_changed_without_pss(self, _sleep):
        with tempfile.TemporaryDirectory() as tmp:
            p = Fake()
            with patch.object(p, "host_pid", side_effect=[123,123,124]):
                self.assertRaises(ValueError, p.run, Path(tmp), 82)
            self.assertEqual(p.taps, [])
            self.assertFalse((Path(tmp)/"complete.json").exists())

    def test_output(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(c,"ROOT",Path(tmp).resolve()):
            base = Path(tmp)
            self.assertRaises(ValueError,c.output_path,base/"out")
            self.assertRaises(ValueError,c.output_path,base/"_verify"/".."/"out")
            path = c.output_path(base/"_verify"/"out")
            self.assertRaises(FileExistsError,c.output_path,path)

    @patch("capture.time.sleep",return_value=None)
    def test_reject_before_tap(self,_sleep):
        p = Fake()
        with tempfile.TemporaryDirectory() as tmp:
            self.assertRaises(ValueError,p.run,Path(tmp),81)
            self.assertEqual(p.taps,[])

    @patch("capture.time.sleep",return_value=None)
    def test_full_run(self,_sleep):
        with tempfile.TemporaryDirectory() as tmp:
            p = Fake()
            out = Path(tmp)
            p.run(out,82,True)
            self.assertEqual(json.loads((out/"complete.json").read_text()), dict(batch=82,pss=True))
            self.assertEqual(p.taps,[("438","2482"),("177","2482")]*11)
            rows = [json.loads(s) for s in (out/"tabs.jsonl").read_text().splitlines()]
            self.assertEqual([r["seq"] for r in rows], list(range(2,24)))
            for filename in ("home1.jsonl","home2.jsonl"):
                self.assertEqual(len((out/filename).read_text().splitlines()),20)
            for path in out.iterdir():
                self.assertIn(path.suffix,(".json",".jsonl"))
                self.assertNotIn(p.serial,path.read_text())
            p.pid = b"124"
            self.assertRaises(ValueError,p.pss,out/"other.jsonl",123)


if __name__ == "__main__":
    unittest.main()
