import test from 'node:test';
import assert from 'node:assert/strict';
import { backupName, backupMatchesItem } from '../backup.js';

const item = { title: 'Library Access Map - Small Scale', id: '9657bb8ea8aa471b9793ad49814eb7cf' };
const date = new Date('2026-12-01T22:54:17.456Z');

test('backup names contain the title, ID and whole-second UTC timestamp', () => {
  assert.equal(backupName(item, 'before', date),
    'Library Access Map - Small Scale_9657bb8ea8aa471b9793ad49814eb7cf_before-2026-12-01T22-54-17Z.json');
  assert.equal(backupName(item, 'before-restore', date),
    'Library Access Map - Small Scale_9657bb8ea8aa471b9793ad49814eb7cf_before-restore-2026-12-01T22-54-17Z.json');
});

test('unsafe and long titles cannot hide the ID or timestamp in the filename', () => {
  const name = backupName({ ...item, title: '  Parks/Trails: "East"\\West?*<>|\n  ' }, 'before', date);
  assert.ok(name.startsWith('Parks-Trails- -East--West------_'));
  assert.ok(!/[<>:"/\\|?*\u0000-\u001f]/.test(name));
  const unicode = backupName({ ...item, title: '地図🗺'.repeat(100) }, 'before-restore', date);
  assert.ok(Buffer.byteLength(unicode) < 255);
  assert.ok(unicode.startsWith('地図🗺'));
  assert.ok(!unicode.includes('\uFFFD'));
  assert.ok(unicode.endsWith(`_${item.id}_before-restore-2026-12-01T22-54-17Z.json`));
  assert.ok(backupName({ ...item, title: '   ' }, 'before', date).startsWith('Untitled item_'));
});

test('restore recognizes new, legacy and browser-numbered backups without relying on the title', () => {
  const names = [
    backupName(item, 'before', date),
    backupName(item, 'before-restore', date),
    `${item.id}-before-2026-12-01T22-54-17-456Z.json`,
    `${item.id}-before-restore-2026-12-01T22-54-17-456Z.json`,
    backupName(item, 'before', date).replace('.json', ' (1).json'),
  ];
  for (const name of names) {
    assert.equal(backupMatchesItem(name, { ...item, title: 'Renamed item' }), true, name);
  }
  const other = { title: `Title mentions ${item.id}`, id: 'a'.repeat(32) };
  assert.equal(backupMatchesItem(backupName(other, 'before', date), item), false);
  assert.equal(backupMatchesItem(`notes_${item.id}.json`, item), false);
});
