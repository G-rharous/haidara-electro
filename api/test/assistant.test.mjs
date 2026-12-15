import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import express from 'express';
import { afterEach, test } from 'node:test';
import { createAssistantHandler } from '../assistant.mjs';

const catalog = [
  { name: 'Tecno T528 New', description: 'Écran 3.0", Type-C, 50 jours standby.', price_xof: null, stock: 0 },
  { name: 'Écouteurs HEPU', description: 'Sans fil, Hi-Fi, OWS, modèle HP-1682.', price_xof: null, stock: 0 },
  { name: 'Pro 6', description: 'Écouteurs sans fil, plusieurs couleurs, réduction de bruit.', price_xof: null, stock: 0 },
  { name: 'AMAYA PD 35W', description: 'Chargeur rapide + câble Type-C, 365 jours garantie.', price_xof: null, stock: 0 },
  { name: 'Chargeur Samsung Adaptive', description: 'Charge rapide + câble micro-USB / USB-C.', price_xof: null, stock: 0 }
];
const env = {
  AI_API_URL: 'https://provider.example/v1/chat/completions',
  AI_API_KEY: 'test-key-not-a-credential',
  AI_MODEL: 'test-model'
};
const openServers = new Set();

afterEach(async () => {
  await Promise.all([...openServers].map((server) => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
  openServers.clear();
});

async function createTestServer({ fetchImpl, settings = env } = {}) {
  const app = express();
  app.use(express.json());
  app.post('/api/assistant', createAssistantHandler({
    queryProducts: async () => catalog,
    fetchImpl,
    env: settings
  }));
  const server = app.listen(0);
  openServers.add(server);
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}/api/assistant`;
}

const examples = [
  {
    question: 'Quel téléphone possède une bonne autonomie ?',
    answer: 'Le Tecno T528 New annonce 50 jours en veille. Son autonomie réelle dépend de l’usage.'
  },
  {
    question: 'Quels écouteurs Bluetooth proposez-vous ?',
    answer: 'Les Écouteurs HEPU et les Pro 6 sont sans fil.'
  },
  {
    question: 'Quel chargeur convient à mon téléphone ?',
    answer: 'L’AMAYA PD 35W inclut un câble Type-C. Indiquez le modèle du téléphone pour confirmer la compatibilité.'
  },
  {
    question: 'Quels sont vos prix ?',
    answer: 'Les prix ne sont pas renseignés dans le catalogue. Merci de les confirmer auprès de la boutique.'
  }
];

test('les exemples du catalogue de test correspondent aux fiches du site', async () => {
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const cards = [...html.matchAll(/<article>([\s\S]*?)<\/article>/g)]
    .map(([, card]) => card.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' '));

  for (const product of catalog) {
    assert.ok(
      cards.some((card) => card.includes(product.name) && card.includes(product.description)),
      `La fiche de ${product.name} doit exister dans index.html`
    );
  }
});

for (const { question, answer } of examples) {
  test(`répond à la question catalogue sans ajouter de prix: ${question}`, async () => {
    let providerRequest;
    const url = await createTestServer({
      fetchImpl: async (target, options) => {
        assert.equal(target, env.AI_API_URL);
        assert.equal(options.headers.Authorization, `Bearer ${env.AI_API_KEY}`);
        providerRequest = JSON.parse(options.body);
        return Response.json({ choices: [{ message: { content: answer } }] });
      }
    });

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question })
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(payload, { answer });
    assert.equal(providerRequest.model, env.AI_MODEL);
    assert.equal(providerRequest.messages[1].content, question);
    const grounding = providerRequest.messages[0].content;
    assert.match(grounding, /Tecno T528 New/);
    assert.match(grounding, /50 jours standby/);
    assert.match(grounding, /Écouteurs HEPU/);
    assert.match(grounding, /AMAYA PD 35W/);
    assert.match(grounding, /price_xof":null/);
    assert.match(grounding, /stock":0/);
    assert.match(grounding, /ne prétends jamais qu’un produit, un prix ou un stock existe si le catalogue ne le confirme pas/);
    assert.doesNotMatch(JSON.stringify(payload), /test-key-not-a-credential/);
  });
}

test('refuse une question vide ou trop longue sans contacter le fournisseur', async () => {
  let providerCalled = false;
  const url = await createTestServer({
    fetchImpl: async () => {
      providerCalled = true;
      return Response.json({});
    }
  });

  for (const question of ['', 'a'.repeat(1001)]) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question })
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'Question invalide.');
  }
  assert.equal(providerCalled, false);
});

test('renvoie une erreur explicite si le fournisseur IA est indisponible', async () => {
  const url = await createTestServer({
    fetchImpl: async () => { throw new Error('provider offline'); }
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[0].question })
  });

  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'Impossible de contacter le conseiller IA.' });
});

test('indique quand la configuration IA est incomplète', async () => {
  const url = await createTestServer({
    fetchImpl: async () => assert.fail('Le fournisseur ne doit pas être appelé.'),
    settings: { ...env, AI_API_KEY: '' }
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: examples[0].question })
  });

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Assistant IA non configuré.' });
});
