import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseUrl, groupTemplates, parseRobots, compileSkip, shouldVisit, pickTemplates } from '../src/crawler/templates.js';

test('normaliseUrl strips hash, query and trailing slash', () => {
  assert.equal(normaliseUrl('/vacatures/?page=2#x', 'https://ex.nl/'), 'https://ex.nl/vacatures');
  assert.equal(normaliseUrl('mailto:a@b.nl', 'https://ex.nl/'), null);
});

test('groupTemplates collapses detail pages', () => {
  const urls = ['https://ex.nl/', 'https://ex.nl/vacatures',
    'https://ex.nl/vacatures/monteur-utrecht', 'https://ex.nl/vacatures/planner-zwolle', 'https://ex.nl/vacatures/developer-123',
    'https://ex.nl/over-ons', 'https://ex.nl/contact'];
  const g = groupTemplates(urls);
  const detail = g.find(x => x.pattern === '/vacatures/[slug]');
  assert.ok(detail);
  assert.equal(detail.urls.length, 3);
  assert.ok(g.find(x => x.pattern === '/vacatures'));
});

test('top-level pages are not collapsed', () => {
  const urls = ['https://ex.nl/a', 'https://ex.nl/b', 'https://ex.nl/c', 'https://ex.nl/d'];
  assert.equal(groupTemplates(urls).length, 4);
});

test('robots disallow and allow', () => {
  const r = parseRobots('User-agent: *\nDisallow: /admin\nAllow: /admin/public\n\nUser-agent: other\nDisallow: /');
  assert.equal(r('/admin/x'), false);
  assert.equal(r('/admin/public/y'), true);
  assert.equal(r('/vacatures'), true);
});

test('skip globs', () => {
  const s = compileSkip('/blog/*, /en/*');
  assert.equal(shouldVisit('https://ex.nl/blog/post', 'https://ex.nl/', s, null), false);
  assert.equal(shouldVisit('https://www.ex.nl/vacatures', 'https://ex.nl/', s, null), true);
  assert.equal(shouldVisit('https://other.nl/', 'https://ex.nl/', s, null), false);
  assert.equal(shouldVisit('https://ex.nl/file.pdf', 'https://ex.nl/', s, null), false);
});

test('pickTemplates puts home first', () => {
  const p = pickTemplates([{ pattern: '/x', urls: [1] }, { pattern: '/', urls: [1] }, { pattern: '/v/[slug]', urls: [1, 2, 3] }], 2);
  assert.deepEqual(p.map(x => x.pattern), ['/', '/v/[slug]']);
});
