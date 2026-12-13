import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const app = fileURLToPath(new URL('../apps/web/', import.meta.url));
const web = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { build: viteBuild, resolveConfig } = await import(web.resolve('vite'));
const vite = createRequire(web.resolve('vite'));
const { build: esbuild } = await import(vite.resolve('esbuild'));
const configFile = fileURLToPath(new URL('../apps/web/vite.config.ts', import.meta.url));
const entry = fileURLToPath(new URL('./fixtures/browser-shims-entry.mjs', import.meta.url));

async function checkRuntime(code) {
  // No Node globals are provided. Keep an existing browser Web Crypto object.
  const crypto = Object.freeze({ browserCrypto: true });
  const context = vm.createContext({ setTimeout, clearTimeout, console, crypto });
  vm.runInContext(code, context, { timeout: 5000 });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.deepEqual(JSON.parse(JSON.stringify(context.chatShimProbe)), {
    text: 'Chat ✓', namedBufferMatches: true, processMatches: true,
    globalMatches: true, formatted: 'chat 2', stream: 'hello', nextTick: true,
  });
  assert.equal(context.crypto, crypto, 'Browser Web Crypto must stay unchanged');
}

test('production bundle supplies only the required Node compatibility behavior', async () => {
  const result = await viteBuild({ root: app, configFile, logLevel: 'silent', build: {
    write: false, minify: false,
    lib: { entry, formats: ['iife'], name: 'ChatShimAcceptance' },
  } });
  const output = (Array.isArray(result) ? result : [result]).flatMap(value => value.output);
  const chunks = output.filter(value => value.type === 'chunk');
  assert.equal(chunks.length, 1);
  await checkRuntime(chunks[0].code);
});

test('development optimizer preserves globals, core imports and workspace resolution', async () => {
  const config = await resolveConfig({ root: app, configFile, logLevel: 'silent' }, 'serve');
  const options = config.optimizeDeps.esbuildOptions;
  const banner = options.banner?.js;
  assert.equal(typeof banner, 'string');
  assert.equal(config.esbuild.banner, banner);
  for (const id of ['crypto', 'node:crypto', 'fs', 'node:fs']) {
    assert.ok(!config.resolve.alias.some(alias => typeof alias.find === 'string'
      ? alias.find === id : alias.find.test(id)), `${id} must not gain a polyfill`);
  }
  // Bundle the exact development banner as a source import so this isolated VM
  // can execute its ESM initialization without a server or a real wallet.
  const result = await esbuild({
    ...options, banner: undefined, bundle: true, write: false, format: 'iife',
    stdin: { contents: `${banner}\n${readFileSync(entry, 'utf8')}`, resolveDir: fileURLToPath(new URL('./fixtures/', import.meta.url)), sourcefile: entry },
    plugins: [...(options.plugins ?? []), { name: 'vite-config-aliases', setup(builder) {
      for (const alias of config.resolve.alias.filter(value => value.find instanceof RegExp)) {
        builder.onResolve({ filter: alias.find }, () => ({ path: alias.replacement }));
      }
    } }],
  });
  await checkRuntime(result.outputFiles[0].text);
});

test('the installed lock graph cannot reintroduce the removed crypto polyfill chain', () => {
  // The old URL/qs shim regression belonged to the removed all-stdlib package.
  // Assert the vulnerable dependency itself is absent, rather than mute its audit.
  const lock = readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8');
  for (const name of ['elliptic', 'crypto-browserify', 'node-stdlib-browser', 'vite-plugin-node-polyfills']) {
    assert.doesNotMatch(lock, new RegExp(`^  ${name}@`, 'm'));
  }
});
