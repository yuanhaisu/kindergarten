"""Offline replay. A comparison is a diagnostic, never a release approval."""
import argparse
from breakdown import check_mode
from integrity import controls as control_values, evidence, check_runtime, validate_session
from preview import validate_preview
import json
import math
import re
import statistics
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def integer(value, low=0, high=65534):
    require(type(value) is int and low <= value <= high, 'invalid integer')
    return value


def stats(values):
    ordered = sorted(values)
    return dict(n=len(values), median=statistics.median(values),
                p95=ordered[math.ceil(len(values)*.95)-1], peak=ordered[-1])


def split_stages(row):
    s = row['stages']
    data, anchor = row['data_ms'], row['render_ms']
    later = max(s['overview'], s['feed'])
    # Only the slower completion belongs on the critical path.
    parts = dict(tabToShow=row['tap_ms']-anchor, setupLogin=s['login'],
                 rights=s['rights']-s['login'], prepare=s['pair']-s['rights'],
                 parallel=later-s['pair'], join=s['joined']-later,
                 apply=data-s['joined'], vue=s['vue']-data,
                 wx=s['wx']-s['vue'], anchor=anchor-s['wx'])
    require(sum(parts.values()) == row['tap_ms'], 'stage total mismatch')
    return parts


def growth_stats(rows):
    def describe(values):
        return dict(first=values[0], mean=statistics.mean(values[1:]), **stats(values[1:]))
    parts = [split_stages(row) for row in rows]
    return dict(path={key: describe([p[key] for p in parts]) for key in parts[0]},
                overlapping={key: describe([r['stages'][key]-r['stages']['pair'] for r in rows])
                             for key in ('overview', 'feed')})


def timing(first, rows, batch, initial_seq=1, growth=False):
    integer(batch, 1, 255)
    require(len(rows) == 22, 'expected 11 round trips')
    for index, row in enumerate([first] + rows):
        check_mode(row, growth)
        require(integer(row['batch']) == batch and integer(row['seq']) == index+initial_seq
                and integer(row['page']) == index % 2 + 1, 'batch, sequence or page mismatch')
        require(integer(row['data_ms']) <= integer(row['render_ms']), 'invalid duration')
        if row['show_ms'] is not None:
            integer(row['show_ms'])
        if index:
            require(integer(row['tap_ms']) >= row['render_ms'], 'invalid tap')
            integer(row['attempt'], 1, 3)
    require(first['tap_ms'] is None, 'unexpected initial tap')
    result = dict(retries=sum(r['attempt']-1 for r in rows))
    if initial_seq == 1:
        start = integer(first['show_ms'])
        result.update(launchToShow=start, launchToData=start+first['data_ms'],
                      launchToAnchor=start+first['render_ms'])
    else:
        result['resumeSeq'] = initial_seq
    for i, page in enumerate(('growth', 'home')):
        result[page] = {key: dict(first=rows[i][key], **stats([r[key] for r in rows[2+i::2]]))
                        for key in ('data_ms', 'render_ms', 'tap_ms')}
    if growth:
        result["growthStagesMs"] = growth_stats(rows[::2])
    return result


def memory(groups):
    pid = None
    last = 0
    result = {}
    for name, rows in groups.items():
        require(len(rows) == 20, 'expected 20 PSS points')
        values = []
        for row in rows:
            pid = pid or integer(row['pid'], 1, 2**31-1)
            require(integer(row['pid'], 1, 2**31-1) == pid, 'process changed')
            t = row['t']
            require(type(t) in (float, int) and math.isfinite(t) and t > last, 'invalid time')
            last = t
            values.append(integer(row['pssKiB'], 1, 2**31-1))
        result[name] = stats(values)
    return result


def lines(file):
    return [json.loads(s) for s in file.read_text(encoding='utf8').splitlines()]


def read_samples(folder, batch, initial_seq=1, growth=False, runtime=False):
    initial = json.loads((folder/'initial.json').read_text(encoding='utf8'))
    rows = lines(folder/'tabs.jsonl')
    result = timing(initial, rows, batch, initial_seq, growth)
    seen = {}
    for row in [initial] + rows:
        check_runtime(row, seen, runtime)
    if runtime:
        result['runtime'] = seen
    groups = ['home1', 'home2']
    if any((folder/(g+'.jsonl')).exists() for g in groups):
        result['pssKiB'] = memory({g: lines(folder/(g+'.jsonl')) for g in groups})
    return result


def verified(folder, *, allow_observation=False):
    def read(name):
        return json.loads((folder/name).read_text(encoding='utf8'))
    binding = read('binding.json')
    require(binding['protocol'] == 1 and re.fullmatch('[a-f0-9]{64}', binding['build']), 'bad binding')
    require(re.fullmatch('[a-f0-9]{40}', binding['sha']) and
            all(re.fullmatch('[a-f0-9]{64}', binding[k]) for k in ('input','lock')), 'bad provenance')
    done = read('complete.json')
    require(done['batch'] == binding['batch'] and type(done['pss']) is bool, 'incomplete run')
    context = read('context.json')
    device = read('device.json')
    observation = (isinstance(context, dict) and set(context) <= {'observationOnly','resumeSeq'}
                   and context.get('observationOnly') is True)
    require(not observation or allow_observation, 'observation is not a paired run')
    controls = [] if observation else control_values(context)
    require((folder/'seal.txt').read_text().strip() == evidence(folder, done['pss']), 'changed evidence')
    controls += [device[k] for k in ('model','android','wechat','screen')]
    controls += [binding[k] for k in ('node','compiler','lock')]
    require(all(isinstance(c, str) and c.strip().lower() not in
                ('', 'unknown','na','n/a','待定','未知') for c in controls), 'missing controls')
    initial_seq = integer(context['resumeSeq'], 2, 233) if 'resumeSeq' in context else 1
    summary = read_samples(folder, binding['batch'], initial_seq, binding.get('growthBreakdown', False),
                           binding.get('runtimeControls', False))
    if 'runtime' in summary:
        require(not observation and binding.get('growthBreakdown') is True and
                context['baseLibrary'] == 'from-strip', 'invalid runtime context')
        validate_session(done.get('session'))
        controls.append(summary['runtime'])
    else:
        require(context.get('baseLibrary') != 'from-strip', 'missing runtime data')
    # Original b85 runs lack both fields and remain individually replayable.
    if 'preview' in done or 'window' in done:
        require('runtime' in summary and done.get('window') in ('00', '01'), 'invalid preview window')
        validate_preview(done.get('preview'), binding, done['session']['startedMs'])
        summary.update(preview=done['preview'], window=done['window'])
    require(done['pss'] == ('pssKiB' in summary), 'PSS mode mismatch')
    if observation:
        summary['observationOnly'] = True
    return controls, binding, summary


def paired(folder):
    return verified(folder)


def replay(folder, batch):
    if any((folder/name).exists() for name in ('binding.json','complete.json','device.json','context.json','seal.txt')):
        _, binding, summary = verified(folder, allow_observation=True)
        require(batch == binding['batch'], 'batch mismatch')
        return summary
    require(batch == 82, 'legacy replay only supports b82')
    result = read_samples(folder, batch)
    reference = json.loads(Path(__file__).with_name('huawei.json').read_text(encoding='utf8'))
    require(result == reference['instrumented']['timingMs'], 'not the historical b82 summary')
    return result


def compare(a, b):
    ca, ba, sa = a
    require(not sa.get('observationOnly') and not b[2].get('observationOnly'), 'uncontrolled run')
    cb, bb, sb = b
    require(ba.get('growthBreakdown', False) == bb.get('growthBreakdown', False), 'different probes')
    require('runtime' not in sa and 'runtime' not in sb, 'series is diagnostic only')
    require(ca == cb and ('pssKiB' in sa) == ('pssKiB' in sb), 'different controls')
    require(ba['batch'] != bb['batch'] and ba['build'] != bb['build'], 'reused batch/build')
    require(not sa['retries'] and not sb['retries'], 'retry requires review')
    checks = {}
    def check(key, x, y, limit):
        require(x > 0 and y > 0, 'zero measurement')
        checks[key] = dict(before=x, after=y, changePct=round(100*(y-x)/x, 3),
                           limitPct=limit, investigate=y*100 > x*(100+limit))
    for page in ('growth', 'home'):
        for stat in ('median', 'p95'):
            check(page+'.render_ms.'+stat, sa[page]['render_ms'][stat],
                  sb[page]['render_ms'][stat], 10)
    for group in sa.get('pssKiB', {}):
        check(group+'.pssKiB.median', sa['pssKiB'][group]['median'],
              sb['pssKiB'][group]['median'], 15)
    return checks


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument('--batch', type=int)
    modes.add_argument('--against', type=Path, help='matched original run')
    args = parser.parse_args()
    if args.against is None:
        report = replay(args.folder, args.batch)
        code = 0
    else:
        checks = compare(paired(args.against), paired(args.folder))
        report = dict(releaseDecision='pending', diagnostics=checks)
        code = 2 if any(c['investigate'] for c in checks.values()) else 0
    print(json.dumps(report, indent=2))
    raise SystemExit(code)
