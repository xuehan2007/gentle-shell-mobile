type Asset = { name: string; digest?: string; size: number };
export type Release = { tag: string; digest: string; mb: number };

function parts(tag: string) {
  const m = /^v(\d+)\.(\d+)\.(\d+)-zh\.(\d+)$/.exec(tag);
  if (!m) throw new Error('Not a Chinese release');
  return m.slice(1).map(Number);
}

export function updateFor(current: string, abi: string, data: {tag_name: string; assets: Asset[]}): Release | null {
  const old = parts(current);
  const next = parts(data.tag_name);
  const first = next.findIndex((n, i) => old[i] !== n);
  if (first < 0 || next[first] < old[first]) return null;
  const asset = data.assets.find((a) => a.name === 'app-' + abi + '-release.apk');
  if (!asset?.digest || !/^sha256:[0-9a-f]{64}$/.test(asset.digest)) throw new Error('Missing APK or checksum');
  return { tag: data.tag_name, digest: asset.digest.slice(7), mb: Math.ceil(asset.size / 1048576) };
}
