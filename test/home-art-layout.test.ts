import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import catalog from '../public/home-art/story-catalog.json';
import {homeArtLayout, HOME_PIECE_SIZE, resolveHomeAnimalId} from '../lib/home-art-layout';
import {HOME_ANIMALS, HOME_ANIMAL_BY_ID, HOME_ANIMAL_STYLES} from '../components/home-animals-data';
import {HomeAnimalArt} from '../components/HomeAnimalArt';

test('active illustrations and all 57 animation frames exist as valid WebPs and stay in frame', () => {
  for (const artwork of catalog) {
    const id = resolveHomeAnimalId(artwork);
    const spec = HOME_ANIMAL_BY_ID[id];
    assert(spec, `metadata exists for ${id}`);
    assert.equal(artwork.frames?.length, 3, `${id} has 3 animation frames`);
    for (const frameSrc of artwork.frames) {
      const fullPath = 'public' + frameSrc;
      assert(existsSync(fullPath), `${frameSrc} exists`);
      const buf = readFileSync(fullPath);
      assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', `${frameSrc} RIFF header`);
      assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', `${frameSrc} WEBP signature`);
    }
    const {x, y, width, height, sx, sy} = homeArtLayout(artwork);
    const [left, top, right, bottom] = artwork.layout.bounds;
    assert.equal(sx, sy, artwork.alt + ' preserves natural proportions');
    const minSpan = spec.juvenile ? 112 : 140;
    assert(Math.max((right - left) * sx, (bottom - top) * sy) >= minSpan, artwork.alt + ' is not undersized');
    assert(x + left * sx >= 6 && x + right * sx <= 294, artwork.alt + ' sides stay in frame');
    assert(y + top * sy >= 0 && y + bottom * sy <= 220, artwork.alt + ' vertical pose');
    assert(width > 0 && height > 0);
  }
});

test('juvenile animals stay visibly more compact than their adult counterparts', () => {
  const renderedArea = (id: string) => {
    const art = catalog.find((item) => resolveHomeAnimalId(item) === id);
    assert(art, `catalog contains ${id}`);
    const {sx, sy} = homeArtLayout(art);
    const [l, t, r, b] = art.layout.bounds;
    return (r - l) * sx * (b - t) * sy;
  };
  assert(renderedArea('uribo') < renderedArea('boar') * 0.78, 'uribo is smaller than adult boar');
  assert(renderedArea('chick') < renderedArea('rooster') * 0.78, 'chick is smaller than adult rooster');
  assert(renderedArea('baby-penguin') < renderedArea('penguin') * 0.78, 'baby penguin is smaller than adult penguin');
});

test('all mascots share a large tile and the retired jellyfish is absent', () => {
  assert.equal(catalog.length, 19);
  assert.equal(HOME_ANIMALS.length, 19);
  assert(!catalog.some((art) => /jellyfish|クラゲ/.test(art.src + art.alt)));
  assert.deepEqual(HOME_PIECE_SIZE, {width: 66, height: 76});
  for (const artwork of catalog) {
    const {pieceX, pieceY} = homeArtLayout(artwork);
    assert(pieceX >= 0 && pieceX + HOME_PIECE_SIZE.width <= 300);
    assert(pieceY >= 0 && pieceY + HOME_PIECE_SIZE.height <= 230);
    assert(['歩', '香', '成香', '桂', '銀', '金', '角', '飛', '馬', '龍', '王', 'と'].includes(artwork.piece));
  }
});

test('every animal starts idle, preloads 3 pose frames, and has an expressive large-amplitude trajectory', () => {
  for (const artwork of catalog) {
    const id = resolveHomeAnimalId(artwork);
    const html = renderToStaticMarkup(React.createElement(HomeAnimalArt, {artwork}));
    assert(!html.includes('data-animating='), `${id} starts in static pose by default`);
    assert(html.includes('class="ha-f1"') && html.includes('class="ha-f2"') && html.includes('class="ha-f3"'), `${id} renders 3 pose layers`);
    assert(HOME_ANIMAL_STYLES.includes(`.ha-${id} .ha-actor`), `${id} has dedicated trajectory rule`);
    // Verify motion amplitude is genuinely large (at least 16px displacement in trajectory rule)
    const ruleIdx = HOME_ANIMAL_STYLES.indexOf(`.ha-${id} .ha-actor`);
    const block = HOME_ANIMAL_STYLES.slice(ruleIdx, ruleIdx + 650);
    const pxMoves = [...block.matchAll(/translate\((-?\d+(?:\.\d+)?)px,\s*(-?\d+(?:\.\d+)?)px\)/g)].map(([, dx, dy]) =>
      Math.hypot(Number(dx), Number(dy))
    );
    assert(Math.max(...pxMoves) >= 18, `${id} has bold visible motion displacement (max=${Math.max(...pxMoves)}px)`);
  }
});
