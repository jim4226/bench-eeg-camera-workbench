// Package only the public, simulated project record. No server, session
// state, device data, or environment variables are read into the document.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

function buildDemo() {
  const source = name => fs.readFileSync(path.join(__dirname, '..', 'web', name), 'utf8');
  let html = source('project.html');
  function replaceOnce(marker, value) {
    const parts = html.split(marker);
    if (parts.length !== 2) throw new Error('Unexpected project template: ' + marker);
    html = parts.join(value);
  }

  replaceOnce('<html lang="en">', '<html lang="en" data-offline-replay>');
  replaceOnce('<meta charset="utf-8">', '<meta charset="utf-8">\n' +
    '<meta http-equiv="Content-Security-Policy" content="' +
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
    "img-src data:; base-uri 'none'; form-action 'none'" + '">');
  replaceOnce('<title>Bench — the project record</title>', '<title>Bench · Offline simulation</title>');
  replaceOnce('<a href="/control">Control</a><a href="/desk">Desk</a>' +
    '<a href="/project" class="here">Record</a>',
    '<a href="#demo-experiment" class="here">Offline simulation</a>' +
    '<a href="#commits">Decisions</a>');
  const style = source('style.css');
  if (/<\/style/i.test(style)) throw new Error('Unexpected style terminator');
  replaceOnce('<link rel="stylesheet" href="/static/style.css">', '<style>\n' + style + '\n</style>');
  for (const name of ['demo.js', 'project.js']) {
    const script = source(name);
    if (/<\/script/i.test(script)) throw new Error('Unexpected script terminator in ' + name);
    replaceOnce('<script src="/static/' + name + '"></script>', '<script>\n' + script + '\n</script>');
  }
  replaceOnce('<script src="/static/tour.js"></script>', '');
  return html;
}

if (require.main === module) {
  const output = process.argv[2] || 'bench-demo.html';
  fs.writeFileSync(output, buildDemo(), { encoding: 'utf8', flag: 'wx' });
  console.log('Open ' + output + ' in a browser. All scores and decisions are simulated.');
}

module.exports = { buildDemo };
