// electron-builder afterPack hook: put the Prime Chat icon and name into the Windows .exe
// using resedit (pure JavaScript), so building on Linux or macOS needs no Wine.
const fs = require('fs'), path = require('path');
exports.default = async ctx => {
  if (ctx.electronPlatformName !== 'win32') return;
  const ResEdit = await import('resedit');
  const R = ResEdit.default || ResEdit;
  const exe = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`);
  const bin = R.NtExecutable.from(fs.readFileSync(exe), { ignoreCert: true });
  const res = R.NtExecutableResource.from(bin);
  const ico = R.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'build', 'icon.ico')));
  const old = R.Resource.IconGroupEntry.fromEntries(res.entries);
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, old.length ? old[0].id : 1, old.length ? old[0].lang : 1033, ico.icons.map(i => i.data));
  const vi = R.Resource.VersionInfo.fromEntries(res.entries)[0];
  if (vi) {
    const lang = vi.getAllLanguagesForStringValues()[0] || { lang: 1033, codepage: 1200 };
    vi.setStringValues(lang, { FileDescription: 'Prime Chat', ProductName: 'Prime Chat', CompanyName: 'Prime Chat', OriginalFilename: 'Prime Chat.exe', InternalName: 'Prime Chat' });
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(bin);
  fs.writeFileSync(exe, Buffer.from(bin.generate()));
  console.log('  • icon and name set on', path.basename(exe));
};
