import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(ROOT, 'build');
const DIST_DIR = path.join(ROOT, 'dist');

fs.mkdirSync(BUILD_DIR, { recursive: true });
fs.mkdirSync(DIST_DIR, { recursive: true });

const bundlePath = path.join(BUILD_DIR, 'bundle.cjs');
const blobPath = path.join(BUILD_DIR, 'sea-prep.blob');
const seaConfigPath = path.join(BUILD_DIR, 'sea-config.json');
const exePath = path.join(DIST_DIR, 'BooleStudy.exe');

console.log('1/4 Bundling server into single CommonJS file...');
await esbuild.build({
  entryPoints: [path.join(ROOT, 'server', 'index.js')],
  outfile: bundlePath,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['node:*'],
  logLevel: 'info',
});

console.log('2/4 Generating Node SEA blob with embedded UI + SQLite DB...');
const seaConfig = {
  main: bundlePath,
  output: blobPath,
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
  assets: {
    'public/index.html': path.join(ROOT, 'public', 'index.html'),
    'public/styles.css': path.join(ROOT, 'public', 'styles.css'),
    'public/app.js': path.join(ROOT, 'public', 'app.js'),
    'public/icon.svg': path.join(ROOT, 'public', 'icon.svg'),
    'data/study_plan.json': path.join(ROOT, 'data', 'study_plan.json'),
    'data/resources.json': path.join(ROOT, 'data', 'resources.json'),
    'data/boole.db': path.join(ROOT, 'data', 'boole.db'),
  },
};
fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2), 'utf8');
execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], { stdio: 'inherit' });

console.log('3/4 Copying Node.js runtime to dist/BooleStudy.exe...');
fs.copyFileSync(process.execPath, exePath);

console.log('4/4 Injecting SEA blob into BooleStudy.exe with postject...');
const postjectBin = path.join(ROOT, 'node_modules', 'postject', 'dist', 'cli.js');
execFileSync(
  process.execPath,
  [
    postjectBin,
    exePath,
    'NODE_SEA_BLOB',
    blobPath,
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    '--overwrite',
  ],
  { stdio: 'inherit' }
);

const sizeMb = (fs.statSync(exePath).size / (1024 * 1024)).toFixed(1);
console.log(`\nBuilt standalone executable: ${exePath} (${sizeMb} MB)`);
