// 自分のプリセットを端末の中（ブラウザーの保存領域 localStorage）に保存する
// 注意：ホーム画面から開いたアプリと Safari では保存領域が別（README に書いてある）
import { clampParams, isValidTarget } from './params.js';

export const STORAGE_KEY = 'fcphoto.presets.v1';
export const MAX_NAME_LENGTH = 30;

function readRaw() {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    if (!text) return [];
    const data = JSON.parse(text);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];   // 読めない・壊れたデータは空として扱う
  }
}

function writeRaw(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    throw new Error('この端末に保存できませんでした（空き容量や、プライベートブラウズを確かめてください）');
  }
}

function normalizeName(name) {
  return typeof name === 'string' ? name.trim() : '';
}

// 保存する形：{ name, params, target? }
//   target：明るさの自動補正の目標（保存したときの写真の、加工後の明るさの中央値）。
//   修正1 までに保存したプリセットには無い → 自動補正をせず、保存した値のまま使う
function entry(name, params, target) {
  const e = { name, params: clampParams(params) };
  if (isValidTarget(target)) e.target = Math.round(target * 10) / 10;
  return e;
}

// [{ name, params, target? }]（保存した順）。値は範囲内に直し、足りない値は「何も変えない値」で埋める
export function listPresets() {
  const out = [];
  const seen = new Set();
  for (const item of readRaw()) {
    if (!item || typeof item !== 'object') continue;
    const name = normalizeName(item.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(entry(name, item.params, item.target));
  }
  return out;
}

// 同じ名前があれば上書きする（並びの位置はそのまま）。target は無くてもよい
export function savePreset(name, params, target) {
  const n = normalizeName(name);
  if (!n) throw new Error('名前を入れてください');
  if (n.length > MAX_NAME_LENGTH) throw new Error(`名前は ${MAX_NAME_LENGTH} 文字までにしてください`);
  const list = listPresets();
  const e = entry(n, params, target);
  const i = list.findIndex((p) => p.name === n);
  if (i >= 0) list[i] = e;
  else list.push(e);
  writeRaw(list);
}

export function deletePreset(name) {
  const n = normalizeName(name);
  const list = listPresets();
  const next = list.filter((p) => p.name !== n);
  if (next.length !== list.length) writeRaw(next);
}
