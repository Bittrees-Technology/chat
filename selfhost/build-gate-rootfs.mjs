// Build-only: reconstruct the established shell-free Noble library slices from
// signed Ubuntu archives until the prebuilt runtime image includes patched glibc.
// This helper and its tools never enter the final image.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.platform !== 'linux' || process.getuid() !== 0) throw Error('Run only in the isolated Linux image build stage.');
const tools = {
  x64: ['amd64', 'f8ba3f3d04165b50d91aae7eb3bcaca2a714f1877d2af005989617937cf2e375ab30d4a50b1308263e61a61ecb79de5c'],
  arm64: ['arm64', '90d2f15242594a20d634a66ed7a2bee7586cfd83498f42b284ca2dcb6ccd29772230172604881e168b5fc12ffd8dda91'],
};
const tool = tools[process.arch];
if (!tool) throw Error('Unsupported runtime architecture.');
const directory = mkdtempSync(join(tmpdir(), 'chat-chisel-'));
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit', timeout: 300000,
  env: { ...process.env, CHISEL_AUTH_DIR: '/nonexistent' } });
async function download(url, file, algorithm, digest) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw Error('Pinned build dependency unavailable.');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 32 * 1024 * 1024) throw Error('Build dependency exceeds its bounded download size.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (createHash(algorithm).update(bytes).digest('hex') !== digest) throw Error('Build dependency integrity mismatch.');
  writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
}
const archive = join(directory, 'chisel.tar.gz');
await download(`https://github.com/canonical/chisel/releases/download/v1.5.0/chisel_v1.5.0_linux_${tool[0]}.tar.gz`, archive, 'sha384', tool[1]);
run('tar', ['-xzf', archive, '--no-same-owner', '-C', directory]);
const wrapper = join(directory, 'chisel-wrapper');
await download('https://raw.githubusercontent.com/canonical/rocks-toolbox/v1.2.1/chisel-wrapper', wrapper, 'sha256', '6186db1e6a9cfb157e3a256a1eff26ba144096b02d4249eba9ac5d6681a646b9');
const definitions = join(directory, 'definitions.tar.gz');
await download('https://codeload.github.com/canonical/chisel-releases/tar.gz/c4cf1e9df3801c8df1e5714f386a599e0e50cb20', definitions, 'sha256', 'a6216d7ded9245ddd65e1dff11e6bf98e40144dc6ced2265ad7ca2a62b77afce');
const release = join(directory, 'release'); mkdirSync(release);
run('tar', ['-xzf', definitions, '--no-same-owner', '--strip-components=1', '-C', release]);
mkdirSync('/rootfs/var/lib/dpkg', { recursive: true });
execFileSync('bash', [wrapper, '--generate-dpkg-status', '/rootfs/var/lib/dpkg/status', '--',
  '--release', release, '--root', '/rootfs', 'base-files_base', 'base-files_chisel', 'base-files_release-info',
  'ca-certificates_data', 'libc6_libs', 'libgcc-s1_libs', 'libssl3t64_libs', 'libstdc++6_libs', 'zlib1g_libs'],
{ stdio: 'inherit', timeout: 300000, env: { ...process.env, CHISEL_AUTH_DIR: '/nonexistent', CHISEL_BIN: join(directory, 'chisel') } });
const record = readFileSync('/rootfs/var/lib/dpkg/status', 'utf8').split(/\n\n/).find(block => /^Package: libc6$/m.test(block));
const version = record?.match(/^Version: (.+)$/m)?.[1];
if (!version) throw Error('Verified libc package metadata missing.');
run('dpkg', ['--compare-versions', version, 'ge', '2.39-0ubuntu8.13']);
console.log(`Signed Ubuntu Noble slices include libc6 ${version}.`);
