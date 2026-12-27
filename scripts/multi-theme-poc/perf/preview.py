"""Local receipt for one preview invocation. No phone, QR or network access."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import secrets
import time

from integrity import build_record


def binding_hash(binding):
    if binding.get('runtimeControls') is not True or binding.get('growthBreakdown') is not True:
        raise ValueError('expected a runtime build')
    data = json.dumps(binding, sort_keys=True, separators=(',', ':'), allow_nan=False)
    return hashlib.sha256(data.encode()).hexdigest()


def info(folder):
    raw = (folder / 'info.json').read_bytes()
    size = json.loads(raw.decode('utf-8-sig'))['size']
    total = size['total']
    if type(total) is not int or total <= 0:
        raise ValueError('invalid preview total')
    packages = size.get('packages')
    if type(packages) is not list or not all(type(pkg) is dict for pkg in packages):
        raise ValueError('missing preview package summary')
    totals = [pkg.get('size') for pkg in packages if pkg.get('name') == 'TOTAL']
    if len(totals) != 1 or type(totals[0]) is not int or totals[0] != total:
        raise ValueError('expected one matching TOTAL package')
    return dict(total=total, infoSha256=hashlib.sha256(raw).hexdigest())


def separate_reference(folder, session):
    ref, run = folder.resolve(), session.resolve()
    if (ref.is_relative_to(run) or run.is_relative_to(ref) or
            any((ref/name).resolve().parent != ref for name in ('reference.json', 'info.json'))):
        raise ValueError('preview reference must be independent of session evidence')


def register(folder, binding):
    # A new invocation can produce identical info bytes. Never infer identity from size.
    ref = dict(version=1, previewId=secrets.token_hex(16), issuedMs=time.time_ns() // 1_000_000,
               bindingSha256=binding_hash(binding), **info(folder))
    with (folder / 'reference.json').open('x', encoding='utf8') as stream:
        json.dump(ref, stream, sort_keys=True)
    return ref


def validate_preview(ref, binding, started_ms):
    fields = {'version', 'previewId', 'issuedMs', 'bindingSha256', 'infoSha256', 'total'}
    if (type(ref) is not dict or set(ref) != fields or
            type(ref['version']) is not int or ref['version'] != 1 or
            type(ref['issuedMs']) is not int or not 0 < ref['issuedMs'] <= started_ms or
            type(ref['total']) is not int or ref['total'] <= 0 or
            not isinstance(ref['previewId'], str) or not re.fullmatch('[a-f0-9]{32}', ref['previewId']) or
            not isinstance(ref['infoSha256'], str) or not re.fullmatch('[a-f0-9]{64}', ref['infoSha256']) or
            ref['bindingSha256'] != binding_hash(binding)):
        raise ValueError('missing, late or mismatched preview reference')


def read_reference(folder, binding):
    ref = json.loads((folder / 'reference.json').read_text(encoding='utf8'))
    validate_preview(ref, binding, time.time_ns() // 1_000_000)
    if any(ref[key] != value for key, value in info(folder).items()):
        raise ValueError('preview info changed')
    return ref


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--batch', type=int, required=True)
    parser.add_argument('--preview-ref', type=Path, required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[3]
    folder = args.preview_ref.resolve()
    base = root / '_verify' / 'p2-timing' / f'b{args.batch}'
    if not (1 <= args.batch <= 255 and folder.parent == base and
            folder.name.startswith('preview-') and (folder/'info.json').resolve().parent == folder):
        parser.error('expected _verify/p2-timing/bN/preview-*/info.json')
    try:
        print(json.dumps(register(folder, build_record(root, args.batch))))
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        parser.error('invalid preview inputs or reference already exists')
