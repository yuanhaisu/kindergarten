import fs from 'node:fs';
import path from 'node:path';
import { hash, read, save } from './core.mjs';

// Scope checkpoints to one output file. A new capture, even of identical pixels,
// must not inherit an older review timestamp.
export function checkpointFor(out, entry, reviewer) {
  const file = path.resolve(entry.file);
  const stamp = fs.statSync(file,{bigint:true}).mtimeNs.toString();
  const sha = hash(fs.readFileSync(file));
  if (sha !== entry.sha) throw Error('截图与已核对清单不一致 ' + entry.page + '/' + entry.state);
  const key = hash(JSON.stringify([1,entry,file,stamp,reviewer]));
  const location = path.join(out+'.parts',key+'.json');
  return {
    load(parse) {
      try {
        const saved = read(location);
        const result = saved.record;
        if (saved.key!==key || saved.digest!==hash(JSON.stringify(result)) ||
            result.page!==entry.page || result.state!==entry.state || result.file!==entry.file ||
            result.model!==reviewer.model || !result.parse_ok || !result.raw ||
            !['pass','fail'].includes(result.verdict) || !Number.isFinite(Date.parse(result.reviewed_at))) return;
        const parsed = parse(result.raw);
        if (parsed?.verdict===result.verdict && JSON.stringify(parsed.blocking)===JSON.stringify(result.blocking)) return result;
      } catch { /* missing or corrupt checkpoint */ }
    },
    store(record) {
      if (hash(fs.readFileSync(file))!==sha || fs.statSync(file,{bigint:true}).mtimeNs.toString()!==stamp)
        throw Error('评审期间截图变化 ' + entry.page);
      save(location,{key,digest:hash(JSON.stringify(record)),record});
    }
  };
}
