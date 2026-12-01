export function backupName(item, label = 'before', date = new Date()) {
  const encoder = new TextEncoder();
  let title = '', bytes = 0;
  // Leave room for the ID and timestamp without splitting a Unicode character.
  for (const character of (item.title || 'Untitled item').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '-').trim()) {
    const size = encoder.encode(character).length;
    if (bytes + size > 160) break;
    title += character;
    bytes += size;
  }
  const stamp = date.toISOString().slice(0, 19).replace(/:/g, '-') + 'Z';
  return `${title.trim() || 'Untitled item'}_${item.id}_${label}-${stamp}.json`;
}

export function backupMatchesItem(fileName, item) {
  const match = fileName.match(/(?:^|_)([0-9a-f]{32})[_-]before(?:-restore)?-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{3})?Z(?: \(\d+\))?\.json$/i);
  return !!match && match[1].toLowerCase() === item.id.toLowerCase();
}
