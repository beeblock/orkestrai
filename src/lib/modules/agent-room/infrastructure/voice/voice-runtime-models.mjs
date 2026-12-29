export function voiceNodeArchive(platform, arch) {
  const version = 'v24.12.0';
  // Pinned against nodejs.org/dist/v24.12.0/SHASUMS256.txt; no system extractor.
  const hashes = {
    'darwin-arm64': '319f221adc5e44ff0ed57e8a441b2284f02b8dc6fc87b8eb92a6a93643fd8080',
    'darwin-x64': 'b82ea4c62fd08e250cab59d625e75d77cc5b0a3d60c6698ebee4545c88a169c5',
    'linux-x64': '6159227e0af7d7c3c6bb2fa900452b04a6cb8841a702a79acc613209d70b04d0',
    'linux-arm64': '9b2a2eeb98a8eb37361224e2a1d060300ad2dd143af58dfdb16de785df0f1228',
    'win32-x64': '9c125f61ae947b52e779095830f9cac267846a043ef7192183c84016aaad2812',
  };
  const sha256 = hashes[`${platform}-${arch}`];
  if (!sha256) return null;
  const dir = `node-${version}-${platform === 'win32' ? 'win' : platform}-${arch}`;
  const format = platform === 'win32' ? 'zip' : 'gz';
  const file = `${dir}.${format === 'zip' ? 'zip' : 'tar.gz'}`;
  const relativeBin = platform === 'win32' ? 'node.exe' : 'bin/node';
  return { id: 'node-runtime', url: `https://nodejs.org/dist/${version}/${file}`, dir,
    bin: `${dir}/${relativeBin}`, format, sha256, required: [relativeBin], onlyFile: `${dir}/${relativeBin}` };
}
