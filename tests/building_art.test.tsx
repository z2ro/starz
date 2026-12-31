import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {buildingArt} from '../frontend/src/universe/buildingArt';

// Instalações shows the districts of the catalog without orbital_battery.
const shown=[...readFileSync('persistent_data/districts/economy.yaml','utf8').matchAll(/^- id: (\w+)$/gm)].map(match=>match[1]).filter(id=>id!=='orbital_battery');

describe('pictures of the installations', () => {
  it('reads the thirteen installations of the catalog', () => { expect(shown).toHaveLength(13); });
  it.each(shown)('%s has a picture', id => { expect(buildingArt[id]).toBeTruthy(); });
  it('gives no picture to two installations', () => {
    const files=shown.filter(id=>buildingArt[id]).map(id=>readFileSync(`frontend/${buildingArt[id].replace(/^.*?(?=assets\/)/,'')}`).toString('base64'));
    expect(new Set(files).size).toBe(files.length);
  });
});
