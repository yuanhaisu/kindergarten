"""Offline only: no phone, no command execution, no images on disk."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture as c


def frame(seq=1, batch=82, data=101, render=116, page=None, start=1):
    im = Image.new("RGB", c.SIZE, "white")
    im.putpixel(((94, 359)[(seq-start) % 2], 2490), (207, 217, 197))
    for y, magic, a, b in [(306, 167, 77 if seq == 1 else 65535, render),
                           (342, 184, data, 65535 if seq == start else 173)]:
        raw = bytes([magic, batch, seq, page or 1+(seq-start) % 2, a >> 8, a & 255, b >> 8, b & 255])
        for i in range(64):
            bit = raw[i // 8] & (128 >> (i % 8))
            im.paste("#ff00ff" if bit else "#00ffff",
                     (i*im.width//64, y, (i+1)*im.width//64, y+36))
    return im


class Fake(c.Probe):
    def __init__(self, device_batch=82):
        super().__init__("dummy-serial")
        self.window = b"mCurrentFocus=Window{abc u0 com.tencent.mm/.plugin.appbrand.ui.AppBrandUI01}"
        self.device_batch = device_batch; self.taps = []
        self.resumed = b"mResumedActivity: ActivityRecord{abc u0 com.tencent.mm/.plugin.appbrand.ui.AppBrandUI01 t123}"
        self.pid = b"123"
        self.top = b"  ACTIVITY com.tencent.mm/.plugin.appbrand.ui.AppBrandUI01 abc pid=123"
        self.model = b"LEM-AL00"

    def adb(self, *args):
        if args[1] == "input":
            self.taps.append(args[-2:])
            return b""
        if args[1] == "pidof":
            return self.pid
        return {
            "window": self.window,
            "activity": self.resumed if args[-1] == "activities" else self.top,
            "meminfo": b"[com.tencent.mm:appbrand0] TOTAL PSS: 600000",
            "package": b"versionName=8.0.0\n",
            "ro.build.version.release": b"12",
            "ro.product.model": self.model
        }[args[2]]

    def read(self, batch, seq):
        self.guard()
        return c.decode(frame(seq,batch=self.device_batch), batch, seq)


class Offline(unittest.TestCase):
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
