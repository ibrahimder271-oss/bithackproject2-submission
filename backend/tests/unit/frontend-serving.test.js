import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GET, HEAD } from '../../app/[[...path]]/route.js';

const ctx = (segments) => ({ params: Promise.resolve({ path: segments }) });

test('frontend route : sert les pages réécrites et les ressources statiques', async () => {
  const home = await GET({}, ctx([]));
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /^text\/html/);
  assert.match(await home.text(), /Manifestations scientifiques/);

  const appPage = await GET({}, ctx(['app']));
  assert.equal(appPage.status, 200);
  assert.match(await appPage.text(), /\/js\/app\/main\.js/);

  const css = await GET({}, ctx(['css', 'style.css']));
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css/);

  const headRes = await HEAD({}, ctx(['openapi.json']));
  assert.equal(headRes.status, 200);
  assert.match(headRes.headers.get('content-type'), /^application\/json/);
  assert.equal((await headRes.text()).length, 0);
});

test('frontend route : rejette les traversées de chemin et fichiers cachés', async () => {
  assert.equal((await GET({}, ctx(['..', 'backend', 'package.json']))).status, 404);
  assert.equal((await GET({}, ctx(['.env']))).status, 404);
  assert.equal((await GET({}, ctx(['e', 'a', 'b']))).status, 404);
  assert.equal((await GET({}, ctx(['inexistant.html']))).status, 404);
});
