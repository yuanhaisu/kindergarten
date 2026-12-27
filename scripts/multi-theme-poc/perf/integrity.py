"""Local integrity checks for paired runs. Protect the reference separately."""
import hashlib
import json


def fingerprint(folder, names, *, expected=None):
    pairs = [[n, hashlib.sha256((folder / n).read_bytes()).hexdigest()] for n in sorted(names)]
    if expected is not None and dict(pairs) != expected:
        raise ValueError('evidence changed before sealing')
    return hashlib.sha256(json.dumps(pairs, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def build_record(root, batch):
    folder = root / '_verify' / 'p2-timing' / ('b' + str(batch))
    binding = json.loads((folder / 'binding.json').read_text(encoding='utf8'))
    if binding['protocol'] != 1 or binding['batch'] != batch:
        raise ValueError('wrong build')
    for sub, key in [('parent/src', 'input'), ('dist', 'build')]:
        base = folder / sub
        paths = [p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file()]
        if not paths or fingerprint(base, paths) != binding[key]:
            raise ValueError('changed ' + key)
    return binding


def evidence(folder, pss, *, expected=None):
    names = ['initial.json', 'tabs.jsonl', 'device.json', 'context.json', 'binding.json', 'complete.json']
    if pss:
        names.extend(['home1.jsonl', 'home2.jsonl'])
    return fingerprint(folder, names, expected=expected)


def controls(data):
    values = [data[k] for k in ('network','fixture','baseLibrary','cache','deviceAlias')]
    if len(data) != len(values) or any(not isinstance(v, str) or v.strip().lower() in
                                      ('','unknown','na','n/a','待定','未知') for v in values):
        raise ValueError('missing or unexpected controls')
    return values


def check_runtime(row, seen, enabled):
    if type(enabled) is not bool:
        raise ValueError('invalid runtime mode')
    fields = {'shape', 'sdk'} if row['page'] == 1 else {'shape'}
    if row.keys() & {'shape', 'sdk'} != (fields if enabled else set()):
        raise ValueError('unexpected runtime fields')
    if not enabled:
        return
    shape = row['shape']
    if type(shape) is not int or not 0 <= shape <= 0xffffffff:
        raise ValueError('invalid data shape')
    key = 'home' if row['page'] == 1 else 'growth'
    if seen.setdefault(key, shape) != shape:
        raise ValueError('data shape changed')
    if key == 'home':
        sdk = row['sdk']
        if type(sdk) is not int or not 0x01000000 <= sdk <= 0xffffffff:
            raise ValueError('invalid SDK version')
        version = f'{sdk >> 24}.{(sdk >> 16) & 255}.{sdk & 65535}'
        if seen.setdefault('sdk', version) != version:
            raise ValueError('SDK version changed')


def validate_session(session):
    if (not isinstance(session, dict) or
            set(session) != {'startedMs', 'endedMs', 'pid', 'before', 'after'} or
            any(type(session[k]) is not int or session[k] <= 0 for k in ('startedMs','endedMs','pid')) or
            session['startedMs'] >= session['endedMs']):
        raise ValueError('invalid session')
    for key in ('before', 'after'):
        sample = session[key]
        validate_battery(sample)
    if session['before']['status'] != session['after']['status']:
        raise ValueError('battery status changed')


def validate_battery(sample):
    if (not isinstance(sample, dict) or set(sample) != {'level','temperature','status'} or
            any(type(v) is not int for v in sample.values()) or
            not 0 <= sample['level'] <= 100 or not -400 <= sample['temperature'] <= 1000 or
            sample['status'] not in (2, 3, 4, 5)):
        raise ValueError('invalid battery sample')
