const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('each store item has a distinct decorative SVG, independent of catalog order', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync('app/static/shop-icons.js', 'utf8'), {window});
  const keys = ['risk','pact','carry','step','swap','extra','win10','balance','immune','win5',
    'shield5','shield10','triple','plus','floor','double','reroll'];
  const icons = keys.map(key => window.shopIcon(key));
  assert.equal(new Set(icons).size,keys.length);
  for (const icon of icons) {
    assert.match(icon,/^<svg .*aria-hidden="true"/);
    assert.notEqual(icon,window.shopIcon('unknown'));
  }
  for(const name of ['index.html','shop-preview.html']){
    const page=fs.readFileSync('app/static/'+name,'utf8');
    assert.match(page,/shop-icons\.js[\s\S]+shop\.js/);
  }
});

test('the dice lab loads its icons before rendering the initial inventory', () => {
  const page = fs.readFileSync('app/static/shop-preview.html','utf8');
  assert.match(page,/shop-icons\.js[\s\S]+shop-preview\.js/);
});
