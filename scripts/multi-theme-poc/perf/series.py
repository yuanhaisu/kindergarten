"""Pool independent controlled sessions of one build. No release decision."""
import argparse
import json
from pathlib import Path

from integrity import evidence
from preview import read_reference, separate_reference
from report import lines, paired, require, split_stages, stats


def read_session(folder, preview_ref=None):
    seal = (folder / 'seal.txt').read_text().strip()
    controls, binding, summary = paired(folder)
    require('runtime' in summary, 'runtime controls required')
    require(not summary['retries'], 'retry requires review')
    require(binding.get('growthBreakdown') is True, 'growth breakdown required')
    require(summary.get('launchToAnchor', 0) > 0, 'missing launch anchor')
    done = json.loads((folder / 'complete.json').read_text(encoding='utf8'))
    session = done['session']
    if preview_ref is not None:
        separate_reference(preview_ref, folder)
        require('preview' in summary, 'legacy session has no preview binding')
        require(summary['preview'] == read_reference(preview_ref, binding), 'wrong preview reference')
    if done['pss']:
        for name in ('home1.jsonl', 'home2.jsonl'):
            for point in lines(folder / name):
                require(point['pid'] == session['pid'], 'PSS host mismatch')
                require(session['startedMs'] <= int(point['t'] * 1000) <= session['endedMs'],
                        'PSS outside session window')
    rows = lines(folder / 'tabs.jsonl')
    require(seal == evidence(folder, done['pss']), 'evidence changed during aggregation')
    conditions = (controls, binding, done['pss'], session['before']['status'], summary.get('preview'))
    return conditions, session, summary, rows


def growth_share(rows):
    parts = [split_stages(row) for row in rows]
    rights = sum(p['rights'] for p in parts)
    parallel = sum(p['parallel'] for p in parts)
    total = sum(row['tap_ms'] for row in rows)
    return dict(rightsMs=rights, parallelMs=parallel, tapMs=total,
                combinedPct=round(100 * (rights + parallel) / total, 2))


def aggregate(folders, preview_ref):
    require(len(folders) >= 3, 'need at least three independent sessions')
    require(preview_ref is not None, 'independent preview reference required')
    runs = sorted((read_session(folder, preview_ref) for folder in folders),
                  key=lambda run: run[1]['startedMs'])
    reference = runs[0][0]
    binding = reference[1]
    pids, samples = set(), set()
    sessions = []
    warm = {'growth': [], 'home': []}
    previous_end = 0
    for conditions, session, summary, rows in runs:
        require(conditions == reference, 'different controls, build, PSS mode or battery status')
        require(session['startedMs'] > previous_end, 'overlapping session windows')
        previous_end = session['endedMs']
        require(session['pid'] not in pids, 'repeated host process')
        pids.add(session['pid'])
        # Ignore formatting and unrelated metadata when checking for a copied run.
        key = tuple((r['data_ms'], r['render_ms'], r['tap_ms']) for r in rows)
        require(key not in samples, 'duplicate tab measurements')
        samples.add(key)
        require(all(0 < r['data_ms'] <= r['render_ms'] <= r['tap_ms'] for r in rows),
                'zero measurement')
        sessions.append(dict(before=session['before'], after=session['after'], **summary))
        warm['growth'].extend(rows[2::2])
        warm['home'].extend(rows[3::2])

    pooled = {page: {metric: stats([r[metric] for r in rows])
                     for metric in ('data_ms', 'render_ms', 'tap_ms')}
              for page, rows in warm.items()}
    pooled['growthShare'] = growth_share(warm['growth'])
    return dict(releaseDecision='pending', batch=binding['batch'], sessions=sessions, pooled=pooled)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folders', nargs='+', type=Path)
    parser.add_argument('--preview-ref', type=Path, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(aggregate(args.folders, args.preview_ref), indent=2))
    except (OSError, TypeError, KeyError, AttributeError, OverflowError):
        parser.error('missing or invalid session evidence')
    except ValueError as error:
        parser.error(str(error))
