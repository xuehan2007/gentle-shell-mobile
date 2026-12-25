import { updateFor } from '../androidRelease';

const abi = 'arm64-v8a';
const old = 'v0.1.3-zh.9';
const apk = {name: 'app-arm64-v8a-release.apk', digest: 'sha256:' + 'a'.repeat(64), size: 1048576};
const release = {tag_name: 'v0.1.3-zh.10', assets: [apk]};
it('compares numeric revisions and upstream versions', () => {
  expect(updateFor(old, abi, release)?.tag).toBe(release.tag_name);
  expect(updateFor(release.tag_name, abi, release)).toBeNull();
  expect(updateFor('v0.1.4-zh.1', abi, release)).toBeNull();
});
it('requires a matching ABI, stable fork tag and SHA256', () => {
  expect(() => updateFor(old, 'x86_64', release)).toThrow();
  expect(() => updateFor(old, abi, {...release, tag_name: 'v0.1.4'})).toThrow();
  expect(() => updateFor(old, abi, {...release, assets: [{...apk, digest: ''}]})).toThrow();
});
