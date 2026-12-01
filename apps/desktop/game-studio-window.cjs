function normalizeGameStudioWindowUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost' && url.hostname !== '::1') return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

module.exports = { normalizeGameStudioWindowUrl };
