// The Node program that runs our server on Windows, as a program of ours: named Rex Desk in the Task Manager, with our icon, and open
// for our signature (the one of its maker is no longer true once a byte of it is changed).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ENGINE } from '../src/engine.js';

const ENGLISH = { lang: 1033, codepage: 1200 }, ICON_NAME = 1;

export async function makeEngine({ project, to, from = process.execPath }) {
  const { NtExecutable, NtExecutableResource, Resource, Data } = await import('resedit'), tauri = path.join(project, 'desktop', 'src-tauri');
  const { productName, version, bundle } = JSON.parse(readFileSync(path.join(tauri, 'tauri.conf.json'), 'utf8')), number = /^\d+(?:\.\d+)*/.exec(version)[0];
  const program = NtExecutable.from(readFileSync(from), { ignoreCert: true }), parts = NtExecutableResource.from(program);
  Resource.IconGroupEntry.replaceIconsForResource(parts.entries, ICON_NAME, ENGLISH.lang, Data.IconFile.from(readFileSync(path.join(tauri, 'icons', 'icon.ico'))).icons.map(icon => icon.data));
  const [details] = Resource.VersionInfo.fromEntries(parts.entries);
  for (const language of details.getAllLanguagesForStringValues()) details.removeAllStringValues(language, true);
  details.setFileVersion(number, ENGLISH.lang); details.setProductVersion(number, ENGLISH.lang);
  details.setStringValues(ENGLISH, {
    ProductName: productName, FileDescription: productName, CompanyName: productName, FileVersion: version, ProductVersion: version, InternalName: path.parse(ENGINE).name, OriginalFilename: ENGINE,
    LegalCopyright: bundle.copyright, Comments: `Runs on Node.js ${process.version}. Node.js is copyright of its contributors.`,
  });
  details.outputToResourceEntries(parts.entries); parts.outputResource(program);
  writeFileSync(to, Buffer.from(program.generate()));
}
