import json
from integrity import evidence
from pathlib import Path
import tempfile
import unittest

from report import replay, timing, memory, compare, paired, stats


def sample(batch, ms=100):
    first = dict(batch=batch, seq=1, page=1, show_ms=77, data_ms=285, render_ms=363, tap_ms=None)
    rows = [dict(batch=batch, seq=n, page=2-n%2, show_ms=None, data_ms=60,
                 render_ms=ms, tap_ms=ms+5, attempt=1) for n in range(2,24)]
    return first, rows


def run(folder, batch, ms=100):
    first, rows = sample(batch, ms)
    for file, body in {
        'initial': first, 'complete':dict(batch=batch, pss=False),
        'device':dict(model='LEM-AL00', android='12', wechat='8.0.81', screen='1136x2690'),
        'binding':dict(protocol=1, build=f'{batch:064x}', batch=batch, node='24', compiler='5',lock='f'*64,sha='a'*40,input='1'*64),
        'context':dict(network='wifi1', fixture='test-a', baseLibrary='3', cache='warm', deviceAlias='A')
    }.items():
        (folder/(file+'.json')).write_text(json.dumps(body))
    (folder/'tabs.jsonl').write_text('\n'.join(map(json.dumps, rows)))
    (folder/'seal.txt').write_text(evidence(folder,False))
    return paired(folder)


class Replay(unittest.TestCase):
    def test_first_round_and_launch(self):
        first, rows = sample(82)
        rows[0].update(render_ms=259,tap_ms=317)
        r = timing(first, rows, 82)
        self.assertEqual(r['launchToAnchor'],440)
        self.assertEqual(r['growth']['tap_ms'],dict(first=317,n=10,median=105,p95=105,peak=105))
        self.assertEqual(stats(range(1,21))['p95'],19)

    def test_reject_incomplete_or_mixed(self):
        for field,value in [('batch',99),('page',1),('seq',3),('tap_ms',None),
                            ('data_ms',101),('render_ms',True),('attempt',0)]:
            first, rows = sample(82)
            rows[0][field] = value
            with self.assertRaises(ValueError):
                timing(first,rows,82)
        with self.assertRaises(ValueError):
            timing(first,rows[:-1],82)

    def test_observation_cannot_be_paired(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            run(folder, 83)
            (folder/'context.json').write_text('{"observationOnly":true}')
            with self.assertRaises(ValueError):
                replay(folder, 83)
            (folder/'seal.txt').write_text(evidence(folder, False))
            self.assertTrue(replay(folder, 83)['observationOnly'])
            with self.assertRaises(ValueError):
                paired(folder)
            (folder/'complete.json').unlink()
            with self.assertRaises(FileNotFoundError):
                replay(folder, 83)

    def test_resume_has_no_launch_metrics(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            run(folder,83)
            first, rows = sample(83)
            for r in [first] + rows:
                r['seq'] += 1
                r['show_ms'] = None
            (folder/'initial.json').write_text(json.dumps(first))
            (folder/'tabs.jsonl').write_text('\n'.join(map(json.dumps,rows)))
            (folder/'context.json').write_text('{"observationOnly":true,"resumeSeq":2}')
            (folder/'seal.txt').write_text(evidence(folder,False))
            result = replay(folder,83)
            self.assertEqual(result['resumeSeq'],2)
            self.assertFalse(any(key.startswith('launch') for key in result))
            with self.assertRaises(ValueError):
                paired(folder)
            with self.assertRaises(ValueError):
                timing(first,rows,83)

    def test_growth_parallelism_and_modes(self):
        first, rows = sample(84)
        for row in rows[::2]:
            row['stages'] = dict(login=1, rights=10, pair=12, overview=50, feed=48,
                                 joined=51, vue=72, wx=83)
        rows[2]['stages'].update(overview=44, feed=50)
        summary = timing(first, rows, 84, growth=True)['growthStagesMs']
        self.assertEqual(summary['path']['parallel']['first'], 38)
        self.assertEqual(summary['path']['parallel']['median'], 38)
        self.assertEqual(sum(x['first'] for x in summary['path'].values()), 105)
        self.assertEqual(summary['overlapping']['feed']['first'], 36)
        with self.assertRaises(ValueError):
            timing(first, rows, 84)
        del rows[2]['stages']
        with self.assertRaises(ValueError):
            timing(first, rows, 84, growth=True)
        with tempfile.TemporaryDirectory() as tmp:
            before = run(Path(tmp), 83)
            after = run(Path(tmp), 84)
            after[1]['growthBreakdown'] = True
            with self.assertRaises(ValueError):
                compare(before,after)

    def test_pss(self):
        points = [dict(t=i+1,pid=3,pssKiB=100+i) for i in range(20)]
        self.assertEqual(memory({'a':points})['a']['median'],109.5)
        for bad in [points[:-1], points[::-1], [*points[:-1],dict(points[-1],pid=4)]]:
            with self.assertRaises(ValueError):
                memory({'a':bad})

    def test_relative_limits_and_controls(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            base = run(folder,1)
            self.assertFalse(any(x['investigate'] for x in compare(base,run(folder,2,110)).values()))
            candidate = run(folder,2,111)
            self.assertTrue(all(x['investigate'] for x in compare(base,candidate).values()))
            with self.assertRaises(ValueError):
                compare(base,base)
            candidate[0][0]='other wifi'
            with self.assertRaises(ValueError):
                compare(base,candidate)
            with (folder/'tabs.jsonl').open('a') as f:
                f.write(' ')
            with self.assertRaises(ValueError):
                paired(folder)
            (folder/'complete.json').unlink()
            with self.assertRaises(FileNotFoundError):
                replay(folder,2)

    def test_missing_provenance(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            run(folder,2)
            self.assertEqual(replay(folder,2)['launchToAnchor'],440)
            data = json.loads((folder/'binding.json').read_text())
            data.pop('input')
            (folder/'binding.json').write_text(json.dumps(data))
            (folder/'seal.txt').write_text(evidence(folder,False))
            with self.assertRaises(KeyError):
                paired(folder)

    def test_pss_threshold_and_retries(self):
        a,b = [([],dict(batch=i,build=str(i)),timing(*sample(i),i)) for i in (1,2)]
        for run_, v in [(a,100),(b,115)]:
            run_[2]['pssKiB']={'home1':stats([v]*20)}
        self.assertFalse(compare(a,b)['home1.pssKiB.median']['investigate'])
        b[2]['pssKiB']['home1']['median']=116
        self.assertTrue(compare(a,b)['home1.pssKiB.median']['investigate'])
        b[2]['retries']=1
        with self.assertRaises(ValueError):
            compare(a,b)


if __name__ == '__main__':
    unittest.main()
