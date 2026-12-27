import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {cards,choices} from '../src/cards.js';

test('three sects, 54 unique effects, all 2187 valid builds',()=>{
  assert.equal(cards.length,54);
  assert.equal(new Set(cards.map(c=>c.id)).size,54);
  for(const sect of ['hwasan','shaolin','tang']){
    let builds=[[]];
    for(let r=1;r<=6;r++){
      builds=builds.flatMap(ids=>{
        const options=choices({augment:sect,cards:ids},r);
        assert.equal(options.length,3);
        return options.map(c=>{
          assert.ok(c.name && c.effect && c.sect===sect && c.round===r);
          return [...ids,c.id];
        });
      });
    }
    assert.equal(new Set(builds.map(ids=>ids.join(','))).size,729);
  }
});

test('all previews are distinct looping WebP files, with separate text for persistent first-round effects',()=>{
  const clips=new Set();
  for(const card of cards){
    const bytes=readFileSync(new URL('../public/previews/'+card.id+'.webp',import.meta.url));
    assert.equal(bytes.toString('ascii',8,16),'WEBPVP8X',card.id);
    const anim=bytes.indexOf('ANIM');
    assert.ok(anim>0 && bytes.readUInt16LE(anim+12)===0,card.id);
    assert.ok(bytes.indexOf('ANMF')!==bytes.lastIndexOf('ANMF'),card.id);
    clips.add(bytes.toString('base64'));
    // H03 has a single effect on entering attack, with no passive contact damage.
    assert.equal(Boolean(card.opening),card.round===1 && card.id!=='H03');
    const option=choices({augment:card.sect,cards:[]},card.round).find(c=>c.id===card.id);
    assert.equal(option.opening,card.opening);
    assert.equal(option.effect,card.effect);
  }
  assert.equal(clips.size,54);
});