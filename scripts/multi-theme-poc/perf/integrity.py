"""Local integrity checks for paired runs. Protect the reference separately."""
import hashlib
import json


def fingerprint(folder, names):
    pairs = [[n, hashlib.sha256((folder / n).read_bytes()).hexdigest()] for n in sorted(names)]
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


def evidence(folder, pss):
    names = ['initial.json', 'tabs.jsonl', 'device.json', 'context.json', 'binding.json', 'complete.json']
    if pss:
        names.extend(['home1.jsonl', 'home2.jsonl'])
    return fingerprint(folder, names)


def controls(data):
    values = [data[k] for k in ('network','fixture','baseLibrary','cache','deviceAlias')]
    if len(data) != len(values) or any(not isinstance(v, str) or v.strip().lower() in
                                      ('','unknown','na','n/a','待定','未知') for v in values):
        raise ValueError('missing or unexpected controls')
    return values
