import json
from pathlib import Path
import tempfile
import unittest

from integrity import evidence
from report import lines
from series import aggregate
from test_report import run


def update(folder, name, **changes):
    path = folder / (name + '.json')
    data = json.loads(path.read_text())
    data.update(changes)
    path.write_text(json.dumps(data))


def seal(folder, pss=False):
    (folder / 'seal.txt').write_text(evidence(folder, pss))


def tabs(folder, rows):
    (folder / 'tabs.jsonl').write_text('\n'.join(map(json.dumps, rows)))
    seal(folder)


def session(i, status=2):
    battery = dict(level=60+i, temperature=320, status=status)
    start = 1700000000000 + i * 300000
    return dict(startedMs=start, endedMs=start+200000, pid=100+i, before=battery, after=battery)


class Series(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folders = [Path(tmp.name)/str(i) for i in range(3)]
        for i, folder in enumerate(self.folders):
            folder.mkdir()
            run(folder, 84, 100+i)
            update(folder, 'binding', growthBreakdown=True, runtimeControls=True)
            update(folder, 'context', baseLibrary='from-strip')
            update(folder, 'initial', sdk=0x03040001, shape=42)
            update(folder, 'complete', session=session(i))
            rows = lines(folder/'tabs.jsonl')
            for row in rows[1::2]:
                row.update(sdk=0x03040001, shape=42)
            for row in rows[::2]:
                row.update(shape=51)
                row['stages'] = dict(login=1, rights=10, pair=12, overview=50, feed=48,
                                     joined=51, vue=72, wx=83)
            rows[0].update(tap_ms=900+i)
            rows[1].update(tap_ms=800+i)
            rows[-1].update(tap_ms=200+i)
            tabs(folder, rows)
        self.last = self.folders[-1]

    def test_warm_pool_and_first_separate(self):
        result = aggregate(self.folders[::-1])
        self.assertEqual(result['releaseDecision'], 'pending')
        self.assertEqual([s['growth']['tap_ms']['first'] for s in result['sessions']], [900,901,902])
        self.assertEqual(result['sessions'][0]['launchToAnchor'], 440)
        pooled = result['pooled']
        self.assertEqual(pooled['home']['tap_ms'], dict(n=30, median=106, p95=201, peak=202))
        self.assertEqual(pooled['growthShare'], dict(rightsMs=270, parallelMs=1140,
                                                    tapMs=3180, combinedPct=44.34))

    def test_changed_runtime(self):
        rows = lines(self.last/'tabs.jsonl')
        for key in ('sdk', 'shape'):
            original = rows[-1][key]
            rows[-1][key] += 1
            tabs(self.last, rows)
            with self.assertRaisesRegex(ValueError, 'changed'):
                aggregate(self.folders)
            rows[-1][key] = original

    def test_missing_or_changed_controls(self):
        with self.assertRaises(ValueError):
            aggregate(self.folders[:2])
        for name, changes in [('complete', dict(session=None)), ('context', dict(cache='cold')),
                              ('binding', dict(input='0'*64)), ('binding', dict(build='2'*64)),
                              ('device', dict(wechat='9')), ('initial', dict(show_ms=None))]:
            path = self.last / (name+'.json')
            original = path.read_bytes()
            with self.subTest(name=name, changes=changes):
                update(self.last, name, **changes)
                seal(self.last)
                with self.assertRaises(ValueError):
                    aggregate(self.folders)
                path.write_bytes(original)
        (self.last/'context.json').write_text('{"observationOnly":true}')
        seal(self.last)
        with self.assertRaisesRegex(ValueError, 'observation'):
            aggregate(self.folders)

    def test_independence(self):
        for bad in [dict(session(2), pid=100), dict(session(1), pid=302), session(2, 3)]:
            update(self.last, 'complete', session=bad)
            seal(self.last)
            with self.assertRaises(ValueError):
                aggregate(self.folders)
        update(self.last, 'complete', session=session(2))
        rows = lines(self.folders[0]/'tabs.jsonl')
        rows[0]['extra'] = 123
        tabs(self.last, rows)
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            aggregate(self.folders)
        rows[0]['attempt'] = 2
        tabs(self.last, rows)
        with self.assertRaisesRegex(ValueError, 'retry'):
            aggregate(self.folders)

    def test_pss_process_binding(self):
        for i, folder in enumerate(self.folders):
            update(folder, 'complete', pss=True)
            for j in (1, 2):
                points = [dict(t=session(i)['startedMs']/1000 + 30*j + k,
                               pid=100+i, pssKiB=1024) for k in range(20)]
                (folder/f'home{j}.jsonl').write_text('\n'.join(map(json.dumps, points)))
            seal(folder, True)
        self.assertIn('pssKiB', aggregate(self.folders)['sessions'][0])
        early_end = session(2)['startedMs'] + 45000
        update(self.last, 'complete', session=dict(session(2), endedMs=early_end))
        seal(self.last, True)
        with self.assertRaisesRegex(ValueError, 'outside'):
            aggregate(self.folders)
        update(self.last, 'complete', session=dict(session(2), pid=200))
        seal(self.last, True)
        with self.assertRaisesRegex(ValueError, 'PSS host'):
            aggregate(self.folders)
