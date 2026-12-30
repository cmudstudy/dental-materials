// 膠牙牙弓圖：咬合面視角，上下兩弓合成一圈，沿橢圓弧長排牙。
import { UPPER, LOWER, toothName, STATUS_LABEL } from './model.js';
const WID = [0, 8.6, 7.8, 8, 8, 8, 10.4, 9.6, 8.6], CX = 180, A = 140, B = 196, CY = [232, 288];

function shape(n, w) {
  const k = n % 10, h = w / 2 - 0.8;
  if (k <= 2) return [`M${-h + 1.5},9Q${-h - 1},-8 ${-h + 4},-12Q0,-16 ${h - 4},-12Q${h + 1},-8 ${h - 1.5},9Q0,16 ${-h + 1.5},9Z`, ''];
  if (k === 3) return [`M${-h},2Q${-h + 1},-10 0,-17Q${h - 1},-10 ${h},2Q${h - 3},14 0,15Q${-h + 3},14 ${-h},2Z`, ''];
  if (k <= 5) return [`M${-h},0C${-h},-13 ${-h + 5},-17 0,-17S${h},-13 ${h},0S${h - 4},17 0,17S${-h},13 ${-h},0Z`, `M${-h + 6},-9.500Q0,-7 ${h - 6},-9.500`];
  return [`M${-h},-8Q${-h},-18 ${-h + 9},-18Q0,-15.500 ${h - 9},-18Q${h},-18 ${h},-8L${h - 1},9Q${h - 1},18 ${h - 9},18Q0,16 ${-h + 9},18Q${-h + 1},18 ${-h + 1},9Z`, `M0,-14V-9.500M0,10V14.500M${-h + 4},0H${-h + 7}M${h - 7},0H${h - 4}`];
}
function layout(list, low) {
  const N = 1200, pts = [], cy = CY[+low], s = low ? 1 : -1;
  let len = 0, px, py;
  for (let i = 0; i <= N; i++) {
    const th = Math.PI * (1 - i / N), x = CX + A * Math.cos(th), y = cy + s * B * Math.sin(th);
    if (i) len += Math.hypot(x - px, y - py);
    pts.push([len, x, y, th]); px = x; py = y;
  }
  const sum = list.reduce((a, n) => a + WID[n % 10], 0), k = len / sum;
  let at = 0, j = 0;
  return list.map(n => {
    const w = WID[n % 10] * k, mid = at + w / 2; at += w;
    while (pts[j][0] < mid) j++;
    const [, x, y, th] = pts[j];
    let nx = Math.cos(th) / A, ny = s * Math.sin(th) / B; const l = Math.hypot(nx, ny); nx /= l; ny /= l;
    return { n, w, x, y, nx, ny, rot: Math.atan2(nx, -ny) * 180 / Math.PI };
  });
}
const POS = [...layout(UPPER, false), ...layout(LOWER, true)];
const f = v => v.toFixed(1);

// info(n) → {stock, status, pending}；pre 是牙位前面的廠別代號（O、T）
export function archSVG(info, sel, pre = '') {
  const arc = (cy, s) => `<path class="gumline" d="M${CX - A},${cy}A${A},${B} 0 0 ${s < 0 ? 1 : 0} ${CX + A},${cy}"/>`;
  return `<svg viewBox="0 0 360 520" role="group" aria-label="牙位圖">${arc(CY[0], -1)}${arc(CY[1], 1)}${POS.map(p => {
    const i = info(p.n), [d, fis] = shape(p.n, p.w), cls = i.status === 'neg' ? 'out neg' : i.status === 'out' ? 'out' : i.stock <= 0 ? 'empty' : i.status === 'low' ? 'low' : '';
    const lab = `${pre}${p.n} ${toothName(p.n)}，庫存 ${i.stock} 顆，${STATUS_LABEL[i.status]}${i.pending ? `，這次 ${i.pending} 顆` : ''}`;
    return `<g class="t ${cls}${sel === p.n ? ' sel' : ''}" role="button" tabindex="0" data-act="tooth" data-n="${p.n}" aria-label="${lab}">
<circle cx="${f(p.x + p.nx * 8)}" cy="${f(p.y + p.ny * 8)}" r="21" fill="transparent"/>
<g transform="translate(${f(p.x)} ${f(p.y)}) rotate(${f(p.rot)})"><path class="body" d="${d}"/>${fis && i.stock > 0 ? `<path class="fis" d="${fis}"/>` : ''}</g>
<text class="n" x="${f(p.x)}" y="${f(p.y)}">${i.stock}</text><text class="id" x="${f(p.x + p.nx * 32)}" y="${f(p.y + p.ny * 31)}">${pre}${p.n}</text>
${i.pending ? `<g class="badge"><circle cx="${f(p.x - p.nx * 22)}" cy="${f(p.y - p.ny * 22)}" r="10"/><text x="${f(p.x - p.nx * 22)}" y="${f(p.y - p.ny * 22)}">${i.pending}</text></g>` : ''}</g>`;
  }).join('')}</svg>`;
}
