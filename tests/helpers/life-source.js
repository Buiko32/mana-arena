const fs = require('node:fs');
const html = fs.readFileSync('app/static/life.html', 'utf8');
const scripts = [...html.matchAll(/src="\/static\/(life(?:-[\w-]+)?\.js)"/g)].map(match => match[1]);
module.exports = scripts.slice(0, scripts.indexOf('life.js') + 1)
  .map(name => fs.readFileSync('app/static/' + name, 'utf8')).join('\n');
