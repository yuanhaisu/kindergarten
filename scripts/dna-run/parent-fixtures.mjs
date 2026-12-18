import { readFileSync } from 'node:fs';

// Only for the isolated record-task fixture. The response itself never closes a task.
export function recordPermissions({ submitted, ended, withdrawn = false }) {
  const writable = submitted === true && ended === false && !withdrawn;
  return { can_modify: writable, can_withdraw: writable };
}

export function transferHistory() {
  function group(date, id, source, asset) {
    const bytes = readFileSync(new URL('./fixtures/' + asset + '.png', import.meta.url));
    const url = 'data:image/png;base64,' + bytes.toString('base64');
    return { date, media: [{ id, source, file_type: 'image', file_url: url, thumb_url: url }] };
  }
  return {
    total: 2, album_summary: { photos: 2, videos: 0 },
    groups: [
      group('2026-12-15', 82001, 'growth', 'snowman'),
      group('2026-03-02', 82002, 'class_album', 'flowers')
    ]
  };
}
