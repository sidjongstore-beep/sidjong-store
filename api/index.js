'use strict';

// Vercel entry point: every /api/* request is handled by the same server code
const handler = require('../server');
const { db, initDatabase } = require('../src/db');

// Replaces the three category drawings with photos. A picture the owner
// has chosen in the admin panel is left alone.
let photos;
function useCategoryPhotos() {
  photos ||= (async () => {
    await initDatabase();
    for (const name of ['cars', 'people', 'education']) {
      await db.prepare('UPDATE categories SET image_url = ? WHERE image_url = ?')
        .run(`/images/cat-${name}.png`, `/images/cat-${name}.svg`);
    }
  })().catch((err) => {
    photos = undefined; // try again on the next request
    console.error('[SIDJONG category photos]', err.message);
  });
  return photos;
}

module.exports = async (req, res) => {
  await useCategoryPhotos();
  return handler(req, res);
};
