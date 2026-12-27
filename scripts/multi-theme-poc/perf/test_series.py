import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from integrity import evidence
from preview import register, read_reference, info
from report import lines, replay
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


def size_info(total):
    return dict(total=total, packages=[dict(name='TOTAL', size=total)])


def preview(folder, binding, total=1787088, issued=1699999999000):
    folder.mkdir()
    (folder/'info.json').write_text(json.dumps(dict(size=size_info(total))))
    with patch('preview.time.time_ns', return_value=issued * 1_000_000):
        return register(folder, binding)


class Series(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folders = [Path(tmp.name)/str(i) for i in range(3)]
        self.ref = Path(tmp.name)/'preview-1'
        for i, folder in enumerate(self.folders):
            folder.mkdir()
            run(folder, 84, 100+i)
            update(folder, 'binding', growthBreakdown=True, runtimeControls=True)
            if i == 0:
                self.binding = json.loads((folder/'binding.json').read_text())
                self.record = preview(self.ref, self.binding)
            update(folder, 'context', baseLibrary='from-strip')
            update(folder, 'initial', sdk=0x03040001, shape=42)
            update(folder, 'complete', session=session(i), window='01', preview=self.record)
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
        result = aggregate(self.folders[::-1], self.ref)
        self.assertEqual(result['releaseDecision'], 'pending')
        self.assertEqual([s['growth']['tap_ms']['first'] for s in result['sessions']], [900,901,902])
        self.assertEqual(result['sessions'][0]['launchToAnchor'], 440)
        pooled = result['pooled']
        self.assertEqual(pooled['home']['tap_ms'], dict(n=30, median=106, p95=201, peak=202))
        self.assertEqual(pooled['growthShare'], dict(rightsMs=270, parallelMs=1140,
                                                    tapMs=3180, combinedPct=44.34))

    def test_same_build_different_previews(self):
        for i, total in enumerate([1787088, 1821830]):
            other = self.ref.parent/f'preview-other-{i}'
            record = preview(other, self.binding, total)
            self.assertNotEqual(record['previewId'], self.record['previewId'])
            update(self.last, 'complete', preview=record)
            seal(self.last)
            for ref in (self.ref, other):
                with self.assertRaisesRegex(ValueError, 'wrong preview'):
                    aggregate(self.folders, ref)

    def test_legacy_replay_and_late_reference(self):
        done = self.last/'complete.json'
        done.write_text(json.dumps(dict(batch=84, pss=False, session=session(2))))
        seal(self.last)
        self.assertNotIn('preview', replay(self.last, 84))
        with self.assertRaisesRegex(ValueError, 'legacy'):
            aggregate(self.folders, self.ref)
        late = preview(self.ref.parent/'preview-late', self.binding, issued=session(2)['endedMs'])
        update(self.last, 'complete', preview=late, window='00')
        seal(self.last)
        with self.assertRaisesRegex(ValueError, 'late'):
            replay(self.last, 84)

    def test_preview_reference_guards(self):
        with self.assertRaises(ValueError):
            aggregate(self.folders, None)
        with self.assertRaises(FileExistsError):
            register(self.ref, self.binding)
        with self.assertRaises(ValueError):
            read_reference(self.ref, dict(self.binding, build='9'*64))
        update(self.ref, 'info', size=size_info(self.record['total'] + 1))
        with self.assertRaisesRegex(ValueError, 'preview info changed'):
            aggregate(self.folders, self.ref)
        for i, total in enumerate([0, -1, True, 11.0, '42']):
            with self.assertRaises(ValueError):
                preview(self.ref.parent/f'bad-{i}', self.binding, total)

    def test_preview_paths_are_independent(self):
        first = self.folders[0]
        for bad in (first, first/'ref', first.parent, self.ref/'..'/first.name):
            bad.mkdir(exist_ok=True)
            for name in ('reference.json', 'info.json'):
                (bad/name).write_bytes((self.ref/name).read_bytes())
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, 'independent'):
                aggregate(self.folders, bad)

    def test_preview_total_is_unambiguous(self):
        pkg = dict(name='TOTAL', size=123)
        for packages in (None, [], [None], [dict(name='part', size=123)], [pkg, pkg],
                         [dict(pkg, size=456)], [dict(pkg, size=123.0)], [dict(name='TOTAL')]):
            update(self.ref, 'info', size=dict(total=123, packages=packages))
            with self.subTest(packages=packages), self.assertRaises(ValueError):
                info(self.ref)
        update(self.ref, 'info', size=dict(total=1, packages=[dict(pkg, size=True)]))
        with self.assertRaises(ValueError):
            info(self.ref)
        update(self.ref, 'info', size=dict(total=123))
        with self.assertRaises(ValueError):
            info(self.ref)

    def test_changed_runtime(self):
        rows = lines(self.last/'tabs.jsonl')
        for key in ('sdk', 'shape'):
            original = rows[-1][key]
            rows[-1][key] += 1
            tabs(self.last, rows)
            with self.assertRaisesRegex(ValueError, 'changed'):
                aggregate(self.folders, self.ref)
            rows[-1][key] = original

    def test_missing_or_changed_controls(self):
        with self.assertRaises(ValueError):
            aggregate(self.folders[:2], self.ref)
        for name, changes in [('complete', dict(session=None)), ('context', dict(cache='cold')),
                              ('binding', dict(input='0'*64)), ('binding', dict(build='2'*64)),
                              ('device', dict(wechat='9')), ('initial', dict(show_ms=None))]:
            path = self.last / (name+'.json')
            original = path.read_bytes()
            with self.subTest(name=name, changes=changes):
                update(self.last, name, **changes)
                seal(self.last)
                with self.assertRaises(ValueError):
                    aggregate(self.folders, self.ref)
                path.write_bytes(original)
        (self.last/'context.json').write_text('{"observationOnly":true}')
        seal(self.last)
        with self.assertRaisesRegex(ValueError, 'observation'):
            aggregate(self.folders, self.ref)

    def test_independence(self):
        for bad in [dict(session(2), pid=100), dict(session(1), pid=302), session(2, 3)]:
            update(self.last, 'complete', session=bad)
            seal(self.last)
            with self.assertRaises(ValueError):
                aggregate(self.folders, self.ref)
        update(self.last, 'complete', session=session(2))
        rows = lines(self.folders[0]/'tabs.jsonl')
        rows[0]['extra'] = 123
        tabs(self.last, rows)
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            aggregate(self.folders, self.ref)
        rows[0]['attempt'] = 2
        tabs(self.last, rows)
        with self.assertRaisesRegex(ValueError, 'retry'):
            aggregate(self.folders, self.ref)

    def test_pss_process_binding(self):
        for i, folder in enumerate(self.folders):
            update(folder, 'complete', pss=True)
            for j in (1, 2):
                points = [dict(t=session(i)['startedMs']/1000 + 30*j + k,
                               pid=100+i, pssKiB=1024) for k in range(20)]
                (folder/f'home{j}.jsonl').write_text('\n'.join(map(json.dumps, points)))
            seal(folder, True)
        self.assertIn('pssKiB', aggregate(self.folders, self.ref)['sessions'][0])
        early_end = session(2)['startedMs'] + 45000
        update(self.last, 'complete', session=dict(session(2), endedMs=early_end))
        seal(self.last, True)
        with self.assertRaisesRegex(ValueError, 'outside'):
            aggregate(self.folders, self.ref)
        update(self.last, 'complete', session=dict(session(2), pid=200))
        seal(self.last, True)
        with self.assertRaisesRegex(ValueError, 'PSS host'):
            aggregate(self.folders, self.ref)
