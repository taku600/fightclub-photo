import { test, assert, assertEqual } from './harness.js';
import { listPresets, savePreset, deletePreset, STORAGE_KEY } from '../js/presets-store.js';
import { NEUTRAL, FIGHT_CLUB, clampParams } from '../js/params.js';

// 試験の前後で、端末に保存されている中身を元に戻す
async function withCleanStorage(fn) {
  const saved = localStorage.getItem(STORAGE_KEY);
  localStorage.removeItem(STORAGE_KEY);
  try {
    await fn();
  } finally {
    if (saved === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, saved);
  }
}

test('自分のプリセット：保存 → 読み込みで同じ値', () => withCleanStorage(() => {
  assertEqual(STORAGE_KEY, 'fcphoto.presets.v1', '保存の名前');
  assertEqual(listPresets(), [], '最初は空');
  const p = { ...FIGHT_CLUB, exposure: -0.5, hslGreen_sat: -20 };
  savePreset('夜の散歩', p);
  const list = listPresets();
  assertEqual(list.length, 1);
  assertEqual(list[0].name, '夜の散歩');
  assertEqual(JSON.stringify(list[0].params), JSON.stringify(clampParams(p)));
  // 端末の保存領域に JSON で入っている
  const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
  assert(Array.isArray(raw) && raw[0].name === '夜の散歩', '保存の形');
}));

test('自分のプリセット：同じ名前は上書き・名前の前後の空白は取る・順番は保存した順', () => withCleanStorage(() => {
  savePreset('A', { ...NEUTRAL, exposure: -1 });
  savePreset('B', { ...NEUTRAL, exposure: 1 });
  savePreset(' A ', { ...NEUTRAL, exposure: -0.3 });
  const list = listPresets();
  assertEqual(list.map((p) => p.name), ['A', 'B']);
  assertEqual(list[0].params.exposure, -0.3, '上書きされた値');
}));

test('自分のプリセット：削除', () => withCleanStorage(() => {
  savePreset('A', NEUTRAL);
  savePreset('B', NEUTRAL);
  deletePreset('A');
  assertEqual(listPresets().map((p) => p.name), ['B']);
  deletePreset('無い名前');   // 無い名前でも例外を出さない
  assertEqual(listPresets().map((p) => p.name), ['B']);
}));

test('自分のプリセット：壊れた JSON でも空の一覧・おかしな値は直す', () => withCleanStorage(() => {
  localStorage.setItem(STORAGE_KEY, '{壊れた');
  assertEqual(listPresets(), [], '壊れた JSON');
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ name: 'x' }));
  assertEqual(listPresets(), [], '配列でない');
  localStorage.setItem(STORAGE_KEY, JSON.stringify([
    null, 5, { name: '' }, { name: 'ok', params: { exposure: 99, foo: 1 } }, { name: 'ok2' },
  ]));
  const list = listPresets();
  assertEqual(list.map((p) => p.name), ['ok', 'ok2'], '読める行だけ');
  assertEqual(list[0].params.exposure, 2, '範囲外は範囲内に');
  assert(!('foo' in list[0].params), '知らない key は捨てる');
  assertEqual(JSON.stringify(list[1].params), JSON.stringify(NEUTRAL), '値の無いものは何も変えない値');
  // 壊れていても、保存すれば正しい形に戻る
  localStorage.setItem(STORAGE_KEY, '{壊れた');
  savePreset('new', NEUTRAL);
  assertEqual(listPresets().map((p) => p.name), ['new']);
}));

test('自分のプリセット：空の名前・長すぎる名前は保存しない（日本語で知らせる）', () => withCleanStorage(() => {
  for (const bad of ['', '   ', 'あ'.repeat(31)]) {
    let msg = '';
    try { savePreset(bad, NEUTRAL); } catch (e) { msg = e.message; }
    assert(/[぀-ヿ一-鿿]/.test(msg), `知らせが無い・日本語でない：「${bad}」→ ${msg}`);
  }
  assertEqual(listPresets(), []);
}));
