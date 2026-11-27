import { test, assert, assertEqual, note } from './harness.js';

// 配るファイル（アプリとして使うもの）：js の中の .js、icons の中の .png（フォルダの中身を一覧で見る）と、
// 一番上の index.html・index.html が読むファイル（一番上は index.html があるため、サーバーが一覧を出さない）
const SERVED = [
  { dir: 'js/', ext: /\.js$/ },
  { dir: 'icons/', ext: /\.png$/ },
];

async function topLevelFiles() {
  const html = await (await fetch('/index.html', { cache: 'no-store' })).text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const refs = [...doc.querySelectorAll('link[href], script[src]')]
    .map((e) => e.getAttribute('href') || e.getAttribute('src'))
    .filter((u) => !u.includes('/'));   // 一番上のファイルだけ（js/・icons/ はフォルダの一覧で見る）
  return ['index.html', ...new Set(refs)];
}

// 試験用のサーバー（python -m http.server）のフォルダの一覧のページから、ファイル名を取り出す
async function listDir(dir) {
  const html = await (await fetch('/' + dir, { cache: 'no-store' })).text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('a[href]')]
    .map((a) => decodeURIComponent(a.getAttribute('href')))
    .filter((h) => !h.endsWith('/') && !h.startsWith('?'));
}

async function swFileList() {
  const src = await (await fetch('/sw.js', { cache: 'no-store' })).text();
  const m = /const FILES = \[([\s\S]*?)\];/.exec(src);
  assert(m, 'sw.js に FILES の一覧が無い');
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}

test('sw.js の保存一覧に、配る全ファイルが入っている', async () => {
  const files = await swFileList();
  const expected = await topLevelFiles();
  for (const { dir, ext } of SERVED) {
    for (const name of await listDir(dir)) if (ext.test(name)) expected.push(dir + name);
  }
  const missing = expected.filter((f) => !files.includes(f));
  assertEqual(missing, [], '一覧に無いファイル');
  // 一覧の中のファイルがすべて実際にある（'./' はページそのもの）
  for (const f of files) {
    const r = await fetch('/' + (f === './' ? '' : f), { cache: 'no-store' });
    assert(r.ok, `一覧にあるのに無いファイル：${f}`);
  }
  assert(files.includes('./'), "'./'（ページそのもの）が無い");
  assertEqual(new Set(files).size, files.length, '一覧の重複');
  note(`保存一覧 ${files.length} 個：${files.join(', ')}`);
  // 版の番号がある
  const src = await (await fetch('/sw.js', { cache: 'no-store' })).text();
  assert(/const VERSION = '[^']+';/.test(src), '版の番号（VERSION）が無い');
});

test('ホーム画面用：manifest・アイコン・apple-touch-icon・service worker の登録', async () => {
  const man = await (await fetch('/manifest.webmanifest', { cache: 'no-store' })).json();
  assertEqual(man.name, 'FIGHT CLUB', 'name');
  assertEqual(man.short_name, 'FIGHT CLUB', 'short_name');
  assertEqual(man.display, 'standalone', 'display');
  assertEqual(man.background_color, '#000000', 'background_color');
  assertEqual(man.theme_color, '#000000', 'theme_color');
  const sizes = man.icons.map((i) => i.sizes).sort();
  assertEqual(sizes, ['180x180', '192x192', '512x512'], 'アイコンの大きさ');
  for (const icon of man.icons) {
    const blob = await (await fetch('/' + icon.src, { cache: 'no-store' })).blob();
    const bm = await createImageBitmap(blob);
    assertEqual(`${bm.width}x${bm.height}`, icon.sizes, `アイコンの実際の大きさ：${icon.src}`);
    assertEqual(icon.type, 'image/png', `種類：${icon.src}`);
  }
  const html = await (await fetch('/index.html', { cache: 'no-store' })).text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  assertEqual(doc.querySelector('link[rel="manifest"]')?.getAttribute('href'), 'manifest.webmanifest', 'manifest の指定');
  const touch = doc.querySelector('link[rel="apple-touch-icon"]');
  assert(touch, 'apple-touch-icon の指定が無い');
  const bm = await createImageBitmap(await (await fetch('/' + touch.getAttribute('href'))).blob());
  assert(bm.width >= 180 && bm.height >= 180, 'apple-touch-icon が 180×180 より小さい');
  assert(doc.querySelector('meta[name="apple-mobile-web-app-capable"]') ||
    doc.querySelector('meta[name="mobile-web-app-capable"]'), '全画面で開く指定が無い');
  assertEqual(doc.querySelector('meta[name="apple-mobile-web-app-title"]')?.getAttribute('content'), 'FIGHT CLUB', 'ホーム画面の名前');
  // アプリの中で service worker を登録している
  const app = await (await fetch('/js/app.js', { cache: 'no-store' })).text();
  assert(/serviceWorker\.register\(\s*'(\.\/)?sw\.js'/.test(app), 'service worker の登録が無い');
});
