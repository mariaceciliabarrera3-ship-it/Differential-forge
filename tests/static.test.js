'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

function optional(name) {
  try {
    return require(name);
  } catch (error) {
    return null;
  }
}

function sourceFiles(directory) {
  return fs
    .readdirSync(path.join(root, directory), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? sourceFiles(path.join(directory, entry.name)) : [path.join(directory, entry.name)]));
}

test('the manifest matches the Forge manifest schema', (t) => {
  const Ajv = optional('ajv');
  const YAML = optional('yaml');
  const schemaPath = path.join(root, 'node_modules/@forge/manifest/out/schema/manifest-schema.json');
  if (!Ajv || !YAML || !fs.existsSync(schemaPath)) return t.skip('ajv, yaml or the manifest schema are not installed');
  const addFormats = optional('ajv-formats');
  const ajv = new Ajv({ allErrors: true, strict: false });
  if (addFormats) addFormats(ajv);
  const validate = ajv.compile(JSON.parse(fs.readFileSync(schemaPath, 'utf8')));
  const manifest = YAML.parse(read('manifest.yml'));
  const valid = validate(manifest);
  assert.equal(valid, true, JSON.stringify(validate.errors, null, 2));
});

test('the manifest points at files and functions that exist', () => {
  const entry = require('../src/index');
  assert.equal(typeof entry.handler, 'function');
  assert.equal(typeof entry.validate, 'function');

  const manifest = read('manifest.yml');
  for (const [, resourcePath] of manifest.matchAll(/^\s+path:\s+(\S+)\s*$/gm)) {
    assert.equal(fs.existsSync(path.join(root, resourcePath)), true, `${resourcePath} is listed as a resource`);
  }
  for (const [, handler] of manifest.matchAll(/^\s+handler:\s+index\.(\w+)\s*$/gm)) {
    assert.equal(typeof entry[handler], 'function', `index.${handler} is exported`);
  }
  assert.match(manifest, /jira:issuePanel:/);
  assert.match(manifest, /jira:workflowValidator:/);
  assert.match(manifest, /jira:projectPage:/);
  assert.match(manifest, /storage:app/);
  assert.match(manifest, /read:jira-work/);
  assert.match(manifest, /write:jira-work/);
});

test('every resolver function the interface calls is defined', () => {
  const { actions } = require('../src/index');
  const called = new Set();
  for (const file of sourceFiles('src/frontend')) {
    for (const [, name] of read(file).matchAll(/\b(?:call|act)\('([A-Za-z]+)'/g)) called.add(name);
  }
  assert.ok(called.size >= 20, `found ${called.size} calls`);
  for (const name of called) {
    if (name === 'getProjectMetrics') continue;
    assert.ok(actions.includes(name), `${name} is called by the interface and defined by the resolver`);
  }
  assert.ok(actions.includes('getProjectMetrics') === false, 'the project page has its own resolver function');
});

test('the interface files parse as JavaScript with JSX', (t) => {
  const parser = optional('@babel/parser');
  if (!parser) return t.skip('@babel/parser is not installed');
  for (const file of sourceFiles('src/frontend')) {
    assert.doesNotThrow(() => parser.parse(read(file), { sourceType: 'module', plugins: ['jsx'] }), `${file} parses`);
  }
});

test('the interface uses UI Kit components only, with no HTML elements', () => {
  for (const file of sourceFiles('src/frontend').filter((name) => name.endsWith('.jsx'))) {
    const source = read(file);
    const elements = [...source.matchAll(/<([a-z][a-z0-9]*)\b/g)].map((match) => match[1]);
    assert.deepEqual(elements, [], `${file} must not use raw HTML elements`);
    assert.ok(!/\bstyle=\{\{/.test(source), `${file} must not use inline styles`);
    assert.ok(!/\bdocument\.|\bwindow\./.test(source), `${file} must not touch the DOM`);
  }
});

test('the storage keys fit the key policy of the storage API', () => {
  const config = require('../src/config');
  const pattern = /^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/;
  for (const key of [`${config.STATE_KEY_PREFIX}10001`, `${config.META_KEY_PREFIX}10001`]) {
    assert.match(key, pattern);
    assert.ok(key.length <= 500);
  }
});
