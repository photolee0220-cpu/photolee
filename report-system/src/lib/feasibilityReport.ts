import { DEFAULT_TARGET, calc, isLhProduct, maxLandFor, productLabel, productOf, rowIsRetail, rowRevenue, rowUnitPrice, toPy, type FeasibilityProject, type FeasibilitySettings, type Result } from './feasibility';
import { judge } from './feasibilityExport';
import { kindLabel, marketGaps, TRADE_KINDS, gapText } from './market';
import { LAW_RULES, ruleChecked, ruleText } from './lawRules';
import { USE_LABEL, computeScale, northGapAt, sunlightText, zoneLimit, type ScaleResult } from './siteScale';

/**
 * 사업성 검토 보고서 (A4 가로, 인쇄 → PDF 저장)
 *  · full: 표지 · 한 장 요약 · 규모 검토 · 설계 개요·층별 면적 · 단면 · 주변 시세 · 사업수지표 · 가정·출처
 *  · proforma: 사업수지표만 (머리글 + 수지표 + 핵심 가정)
 *  · 지금 화면의 숫자로 만든다. 금액 단위 천원 (요약은 억)
 */

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const won = (v: number) => Math.round(v).toLocaleString('ko-KR');
const eok = (v: number) => `${(v / 100_000).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억`;
const pct = (v: number | null) => (v == null ? '-' : `${(v * 100).toFixed(2)}%`);
const m2 = (v: number) => `${v.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}㎡`;
const py = (v: number) => `${toPy(v).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}평`;
const NAVY = '#2c3a52';

export interface ReportOpts { kind: 'full' | 'proforma'; byName(id: string): string; author: string; logoUrl: string }

export function feasibilityReportHtml(p: FeasibilityProject, s: FeasibilitySettings, o: ReportOpts): string {
  const d = p.data;
  const r = calc(d, { constructionMarginPct: s.constructionMarginPct ?? null });
  const sc = d.site ? computeScale(d.site.scale) : null;
  const now = new Date(Date.now() + 9 * 3600_000);
  const date = now.toISOString().slice(0, 10);
  const docNo = `SDK-${date.replace(/-/g, '')}-${(p.id.replace(/[^a-zA-Z0-9]/g, '').slice(-4) || '0000').toUpperCase()}`;
  const addr = (d.site?.land?.address ?? d.address ?? '').replace(/\s*\(예시\)$/, '') || '주소 미입력';
  const product = productLabel(productOf(d));
  const use = d.site ? USE_LABEL[d.site.scale.use] : '';
  const ctx: Ctx = { d, r, s, sc, addr, docNo, date, logo: o.logoUrl, page: 0 };

  const pages = o.kind === 'full'
    ? [cover(ctx, product, use, o.author), summaryPage(ctx), ...(sc ? [lawPage(ctx), overviewPage(ctx), sectionPage(ctx)] : []), ...(d.market ? [marketPage(ctx)] : []), proformaPage(ctx), assumptionsPage(ctx, o)]
    : [proformaPage(ctx, true)];
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(o.kind === 'full' ? '사업성 검토 보고서' : '사업수지표')} — ${esc(p.name)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css">
<style>${CSS}</style></head><body>${pages.join('')}</body></html>`;
}

interface Ctx { d: FeasibilityProject['data']; r: Result; s: FeasibilitySettings; sc: ScaleResult | null; addr: string; docNo: string; date: string; logo: string; page: number }

const CSS = `
@page{size:A4 landscape;margin:0}
*{box-sizing:border-box}
body{margin:0;background:#e9ecf1;font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif;color:#1b2433;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-size:11px;line-height:1.45}
.pg{width:297mm;height:210mm;margin:10px auto;background:#fff;position:relative;padding:12mm 15mm 14mm;overflow:hidden;page-break-after:always;break-after:page;display:flex;flex-direction:column}
.pg:last-child{page-break-after:auto;break-after:auto}
@media print{body{background:#fff}.pg{margin:0;box-shadow:none}}
.hd{display:flex;align-items:center;gap:10px;border-bottom:1px solid #dfe3ea;padding-bottom:7px;margin-bottom:9px}
.hd img{width:30px;height:30px}
.hd .co{font-weight:800;font-size:14px;color:${NAVY};letter-spacing:-.02em}.hd .co small{display:block;font-weight:600;font-size:8.5px;letter-spacing:.18em;color:#7b8594}
.hd .r{margin-left:auto;text-align:right;color:#5d6675;font-size:10px}.hd .r b{color:#1b2433;font-weight:700}
.eb{font-size:9px;letter-spacing:.32em;color:#3b63b5;font-weight:700;text-transform:uppercase}
h2{font-size:22px;margin:1px 0 9px;letter-spacing:-.03em}
h3{font-size:12.5px;margin:0 0 5px;color:${NAVY}}
.ft{margin-top:auto;display:flex;justify-content:space-between;border-top:1px solid #e3e6eb;padding-top:5px;color:#8a93a1;font-size:8.5px}
table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid #e3e6eb;padding:3px 6px;text-align:left;vertical-align:top}
th{background:#f1f4f8;color:#4a5363;font-weight:700;font-size:10px}
.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.mut{color:#7b8594}.sm{font-size:9.5px}.xs{font-size:8.5px}
.g2{display:grid;grid-template-columns:1fr 1fr;gap:12px}.g3{display:grid;grid-template-columns:repeat(3,1fr);gap:9px}.g4{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.kpi{background:#f3f6fb;border-radius:7px;padding:7px 10px}.kpi span{display:block;color:#6b7482;font-size:9.5px}.kpi b{font-size:17px;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.kpi i{font-style:normal;display:block;color:#6b7482;font-size:9px}
.box{border:1px solid #e1e5ec;border-radius:7px;padding:8px 10px}
.tag{display:inline-block;border-radius:4px;padding:0 5px;font-size:9px;font-weight:700}
.ok{color:#1f8a5b}.warn{color:#b45309}.danger{color:#c81e1e}.note{color:#4a5363}
.bok{background:#e6f5ee;color:#1f8a5b}.bwarn{background:#fdf1e1;color:#b45309}.bnote{background:#eef1f5;color:#4a5363}.bdanger{background:#fde8e8;color:#c81e1e}
tr.sub td{background:#f7f9fb;font-weight:700}tr.tot td{background:#eef2f8;font-weight:800;border-top:1.5px solid ${NAVY}}
.cv{padding:0;justify-content:space-between}
.cv .top{padding:15mm 18mm 0;display:flex;align-items:center;gap:14px}
.cv .top img{width:64px;height:64px}
.cv .top .nm{font-size:25px;font-weight:800;color:${NAVY};letter-spacing:-.03em}.cv .top .nm small{display:block;font-size:10.5px;letter-spacing:.3em;color:#7b8594;font-weight:600;margin-top:2px}
.cv .top .meta{margin-left:auto;text-align:right;font-size:10px;color:#6b7482;line-height:1.7}.cv .top .meta b{display:block;color:#1b2433;font-size:12px;letter-spacing:.06em}
.cv .mid{padding:0 18mm}
.cv .mid .eb{margin-bottom:6px}
.cv .mid h1{font-size:40px;line-height:1.15;margin:0;letter-spacing:-.04em}
.cv .mid p{font-size:20px;color:#5b6576;margin:8px 0 0;letter-spacing:-.02em}
.cv .mid .chips{margin-top:16px;display:flex;gap:8px;flex-wrap:wrap}.cv .mid .chips span{border:1px solid #d5dbe5;border-radius:999px;padding:3px 11px;font-size:11px;color:#3f4857}
.cv .low{padding:0 18mm 9mm;display:flex;justify-content:space-between;align-items:flex-end;font-size:9.5px;color:#7b8594;gap:20px}
.cv .low .who b{color:#1b2433;font-size:11.5px}
.cv .band{background:${NAVY};color:#dfe6f2;padding:9px 18mm;display:flex;justify-content:space-between;font-size:10px;letter-spacing:.16em}
.line{height:3px;width:46px;background:#3b63b5;margin:0 0 10px}
.cmp th,.cmp td{padding:1.5px 5px;font-size:9px;line-height:1.28}.cmp h3{font-size:11.5px;margin-bottom:3px}
`;

function header(c: Ctx, eyebrow: string, title: string): string {
  c.page += 1;
  return `<div class="hd"><img src="${esc(c.logo)}" alt=""><div class="co">사닥다리종합건설<small>SADAKDARI CONSTRUCTION</small></div>
  <div class="r"><b>${esc(c.addr)}</b><br>${esc(c.docNo)} · ${esc(c.date)}</div></div>
  <div class="eb">${esc(eyebrow)}</div><h2>${esc(title)}</h2>`;
}
const footer = (c: Ctx) => `<div class="ft"><span>© 사닥다리종합건설 · 사업성 사전검토 · 내부 검토용 · 인허가·실시설계는 건축사사무소 확인</span><span>${esc(c.docNo)} · ${c.page}</span></div>`;
const page = (c: Ctx, eyebrow: string, title: string, body: string) => { const h = header(c, eyebrow, title); return `<section class="pg">${h}${body}${footer(c)}</section>`; };

/* ───────────── 1. 표지 ───────────── */
function cover(c: Ctx, product: string, use: string, author: string): string {
  c.page += 1;
  const d = c.d;
  const chips = [d.zoning, d.landM2 ? `대지 ${m2(d.landM2)} (${py(d.landM2)})` : '', c.sc ? `지상 ${c.sc.floorsAbove}층${d.site?.scale.basements ? ` / 지하 ${d.site.scale.basements}층` : ''}` : d.scale, c.r.gfaM2 ? `연면적 ${m2(c.r.gfaM2)}` : '', c.r.units ? `${c.r.units}세대` : ''].filter(Boolean);
  return `<section class="pg cv">
  <div class="top"><img src="${esc(c.logo)}" alt="사닥다리종합건설 로고"><div class="nm">사닥다리종합건설<small>SADAKDARI CONSTRUCTION CO., LTD.</small></div>
    <div class="meta">DOC. NO<b>${esc(c.docNo)}</b>DATE<b>${esc(c.date)}</b></div></div>
  <div class="mid"><div class="eb">Pre-development Feasibility Report</div><div class="line"></div>
    <h1>${esc(c.addr)}</h1>
    <p>${esc(product)}${use ? ` · ${esc(use)}` : ''} · 신축 사업성 사전검토</p>
    <div class="chips">${chips.map((x) => `<span>${esc(x)}</span>`).join('')}</div></div>
  <div class="low"><div class="who">작성 <b>${esc(author)}</b> · 사업성 검토 시스템</div>
    <div style="text-align:right;max-width:150mm">본 검토는 토지 매입·기획 단계의 사전 검토입니다. 법규·시세는 공공데이터와 법제처 원문을 기준으로 계산했으며,<br>인허가·실시설계는 건축사사무소 검토가 필요합니다. 투자 결정의 단독 근거로 쓰지 않습니다.</div></div>
  <div class="band"><span>SADAKDARI · FEASIBILITY REVIEW</span><span>CONFIDENTIAL · 내부 검토용</span></div>
</section>`;
}

/* ───────────── 2. 한 장 요약 ───────────── */
function summaryPage(c: Ctx): string {
  const { d, r, s } = c;
  const j = judge(r.margin, s);
  const target = s.target ?? DEFAULT_TARGET;
  const ml = maxLandFor(d, target / 100);
  const tone = j.tone === 'neutral' ? 'note' : j.tone;
  const landRef = marketGaps(d, d.market ?? null).find((g) => g.key === 'land');
  const build = d.groups.find((g) => g.isConstruction)?.items.find((i) => i.key === 'build');
  const line = r.margin == null ? '매출 입력이 필요합니다' : `수익률 ${pct(r.margin)} — ${j.label}${ml != null && r.landPy ? ` · 목표 ${target}%를 맞추려면 토지를 평당 ${Math.round(ml / r.landPy / 10).toLocaleString()}만원 이하로` : ''}`;
  const body = `
  <div class="box" style="margin-bottom:9px;border-color:#cfd8e6;background:#f8fafd"><span class="tag b${tone}">${esc(j.label)}</span> <b style="font-size:15px">${esc(line)}</b></div>
  <div class="g4">
    <div class="kpi"><span>매출 (부가세 제외)</span><b>${eok(r.revenue)}</b><i>${won(r.revenue)}천원</i></div>
    <div class="kpi"><span>총사업비</span><b>${eok(r.cost)}</b><i>${won(r.cost)}천원</i></div>
    <div class="kpi"><span>사업이익</span><b class="${r.profit < 0 ? 'danger' : ''}">${eok(r.profit)}</b><i>${won(r.profit)}천원</i></div>
    <div class="kpi"><span>수익률 (매출 대비)</span><b class="${tone}">${pct(r.margin)}</b><i>총사업비 대비 ${pct(r.costReturn)}</i></div>
  </div>
  <div class="g3" style="margin-top:9px">
    <div class="box"><h3>토지가 판단</h3><table>
      <tr><td>지금 토지 매입가</td><td class="n"><b>${eok(r.land)}</b>${r.landPy ? ` · 평당 ${Math.round(r.land / r.landPy / 10).toLocaleString()}만원` : ''}</td></tr>
      <tr><td>목표 ${target}% 최대 토지가</td><td class="n"><b>${ml == null ? '-' : eok(ml)}</b>${ml != null && r.landPy ? ` · 평당 ${Math.round(ml / r.landPy / 10).toLocaleString()}만원` : ''}</td></tr>
      <tr><td>여유 / 초과</td><td class="n ${ml != null && ml >= r.land ? 'ok' : 'danger'}">${ml == null ? '-' : ml >= r.land ? `여유 ${eok(ml - r.land)}` : `초과 ${eok(r.land - ml)}`}</td></tr>
      ${landRef?.market != null ? `<tr><td>주변 토지 최근 1년 최고가</td><td class="n">평당 ${Math.round(landRef.market).toLocaleString()}만원 <span class="mut">(${landRef.count}건)</span></td></tr><tr><td>우리 값 차이</td><td class="n">${gapText(landRef.gap)}</td></tr>` : ''}
    </table></div>
    <div class="box"><h3>규모</h3><table>
      <tr><td>대지 · 용도지역</td><td class="n">${m2(d.landM2)} · ${esc(d.zoning || '-')}</td></tr>
      <tr><td>연면적 (지상+지하)</td><td class="n">${m2(r.gfaM2)} (${r.gfaPy.toFixed(1)}평)</td></tr>
      <tr><td>층수</td><td class="n">${esc(d.scale || '-')}</td></tr>
      <tr><td>건폐율 / 용적률</td><td class="n">${d.coverage}% / ${d.far}%</td></tr>
      <tr><td>세대 · 주차</td><td class="n">${r.units}세대 · ${d.parking}대</td></tr>
    </table></div>
    <div class="box"><h3>핵심 가정</h3><table>
      <tr><td>사업 유형</td><td class="n">${esc(productLabel(productOf(d)))}</td></tr>
      <tr><td>공사비</td><td class="n">평당 ${build ? Math.round(Number(build.value) / 10).toLocaleString() : '-'}만원</td></tr>
      <tr><td>공사기간</td><td class="n">${d.months}개월</td></tr>
      <tr><td>대출 · 금리</td><td class="n">${eok(r.loan)} · ${d.finance?.rate ?? 8}%</td></tr>
      ${r.lh ? `<tr><td>LH 토지 감정가</td><td class="n">${eok(r.lh.appraisal)}${r.lh.appraisalAuto ? ' <span class="mut">(매입가와 같게)</span>' : ''}</td></tr><tr><td>LH 건물값</td><td class="n">${eok(r.lh.building)}</td></tr>` : ''}
    </table></div>
  </div>
  <div class="g2" style="margin-top:9px">
    <div class="box"><h3>지출 구성</h3><table>${r.groups.filter((g) => g.total > 0).sort((a, b) => b.total - a.total).map((g) => `<tr><td>${esc(g.name)}</td><td class="n">${won(g.total)}</td><td class="n mut">${r.cost ? ((g.total / r.cost) * 100).toFixed(1) : 0}%</td></tr>`).join('')}<tr class="tot"><td>합계</td><td class="n">${won(r.cost)}</td><td class="n">100%</td></tr></table></div>
    <div class="box"><h3>확인이 필요한 것</h3><ul style="margin:0;padding-left:15px" class="sm">${checkList(c).map((x) => `<li>${x}</li>`).join('') || '<li class="mut">특이 사항 없음</li>'}</ul></div>
  </div>`;
  return page(c, 'Executive Summary', '한 장 요약', body);
}

function checkList(c: Ctx): string[] {
  const out: string[] = [];
  const { d, sc } = c;
  if (sc) sc.checks.filter((x) => x.status === 'warn').forEach((x) => out.push(`<b>${esc(x.item)}</b> ${esc(x.value)}`));
  (d.site?.land?.plans ?? []).forEach((p) => { if (/지구단위|정비|재개발|재건축|특별계획|고도|경관/.test(p)) out.push(`토지이용계획: ${esc(p)} — 결정 내용 확인`); });
  if (d.site?.land?.jimok && d.site.land.jimok !== '대') out.push(`지목이 '${esc(d.site.land.jimok)}' — 전용 부담금·개발행위 확인`);
  if (c.sc?.limit?.temp) out.push(`용적률 한시 완화 ${c.sc.limit.far}% 적용 (${esc(c.sc.limit.temp.until)}까지 허가·신고) — 전용 85㎡ 이하 조건`);
  return out.slice(0, 7);
}

/* ───────────── 3. 규모 검토 (건폐율·용적률·층수 + 법규 확인) ───────────── */
function lawPage(c: Ctx): string {
  const sc = c.sc!;
  const sInput = c.d.site!.scale;
  const lim = sc.limit;
  const base = zoneLimit(sInput.zoning, sInput.region, sInput.lawdCd, false);
  const mark = (st: string) => (st === 'ok' ? '<span class="tag bok">✓ 충족</span>' : st === 'warn' ? '<span class="tag bwarn">⚠ 주의</span>' : '<span class="tag bnote">ⓘ 확인</span>');
  const plans = c.d.site?.land?.plans ?? [];
  const n = { ok: sc.checks.filter((x) => x.status === 'ok').length, note: sc.checks.filter((x) => x.status === 'note').length, warn: sc.checks.filter((x) => x.status === 'warn').length };
  const body = `<div style="display:grid;grid-template-columns:88mm 1fr;gap:12px">
    <div>
      <div class="box" style="background:#eef3fb;border-color:#d7e2f4"><div class="eb" style="letter-spacing:.2em">Designated Zone</div><div style="font-size:21px;font-weight:800;margin-top:2px">${esc(sInput.zoning || '확인 필요')}</div><div class="mut sm">${esc(lim?.city ?? '')}</div></div>
      <div class="box" style="margin-top:7px"><h3>건폐율 ${lim ? `${sInput.coverage ?? lim.cov}%` : '-'}</h3><div class="xs mut">${esc(sInput.coverage != null ? '직접 입력' : lim?.rule ?? '')}</div></div>
      <div class="box" style="margin-top:7px"><h3>용적률 ${lim ? `${sInput.far ?? lim.far}%` : '-'}${lim?.temp && sInput.far == null ? ` <span class="tag bnote">조례 ${base?.far}% → 한시 ${lim.far}%</span>` : ''}</h3><div class="xs mut">${esc(sInput.far != null ? '직접 입력' : lim?.temp ? `${lim.rule} · ${lim.temp.rule} (${lim.temp.until}까지 허가·신고)` : lim?.rule ?? '')}</div></div>
      <div class="box" style="margin-top:7px"><h3>정북 일조</h3><div class="sm">${esc(sc.usedSunlight ? sunlightText(sInput.region) : '대지 치수가 없거나 주거지역이 아님')}</div></div>
      ${plans.length ? `<div class="box" style="margin-top:7px;border-color:#f1d9b3;background:#fffaf1"><h3 class="warn">토지이용계획 ${plans.length}건</h3><div class="xs">${plans.map(esc).join(' · ')}</div></div>` : ''}
    </div>
    <div>
      <table><tr><th style="width:28mm">항목</th><th>값</th><th>근거</th><th style="width:17mm">판정</th></tr>
      ${sc.checks.map((x) => `<tr><td><b>${esc(x.item)}</b></td><td>${esc(x.value)}</td><td class="xs mut">${esc(x.rule)}</td><td>${mark(x.status)}</td></tr>`).join('')}
      </table>
      <p class="xs mut" style="margin-top:5px">✓ ${n.ok} · ⓘ ${n.note} · ⚠ ${n.warn} · 법규 숫자는 법제처 원문 대조 기준 (법규 기준표 확인일 ${esc(ruleChecked('sunlight'))})</p>
    </div></div>`;
  return page(c, 'Scale Review', '규모 검토', body);
}

/* ───────────── 4. 설계 개요 · 층별 면적 ───────────── */
function overviewPage(c: Ctx): string {
  const sc = c.sc!;
  const sIn = c.d.site!.scale;
  const land = c.d.site?.land;
  const rows: [string, string][] = [
    ['대지위치', c.addr], ['지목', land?.jimok || '확인 필요'], ['용도지역', sIn.zoning || '확인 필요'], ['건물 용도', USE_LABEL[sIn.use]],
    ['대지면적', `${m2(sIn.landM2)} (${py(sIn.landM2)})${sIn.lossM2 ? ` · 도로 후퇴 등 ${m2(sIn.lossM2)} 제외` : ''}`],
    ['건폐율 / 용적률', `적용 ${sc.appliedCov.toFixed(1)}% / ${sc.appliedFar.toFixed(1)}% (한도 ${sIn.coverage ?? sc.limit?.cov ?? '-'}% / ${sIn.far ?? sc.limit?.far ?? '-'}%)`],
    ['건축면적', `${m2(sc.buildingM2)} (${py(sc.buildingM2)})`], ['연면적', `${m2(sc.totalM2)} (${py(sc.totalM2)}) · 지상 ${m2(sc.aboveM2)} + 지하 ${m2(sc.belowM2)}`],
    ['용적률 산정용', `${m2(sc.farGfaM2)} (${py(sc.farGfaM2)})`], ['층수 / 높이', `지하 ${sIn.basements}층 / 지상 ${sc.floorsAbove}층 · ${sc.height.toFixed(1)}m`],
    ['세대수', `${sc.units}세대 (평균 전용 ${sIn.unitM2}㎡ · 전용률 ${sIn.efficiency}%)`], ['주차', `법정 ${sc.parkingNeed}대 · ${sc.parkingRule}`],
    ['조경', sc.landscapeM2 ? `${m2(sc.landscapeM2)} 이상` : '의무 없음'], ['승강기', sc.elevator ? '설치 의무 (건축법 §64)' : '의무 아님'],
  ];
  const fl = [...sc.floors].reverse();
  const body = `<div style="display:grid;grid-template-columns:1fr 1.05fr;gap:12px">
    <table>${rows.map(([k, v]) => `<tr><th style="width:27mm">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
    <div><table><tr><th>층</th><th>용도</th><th class="n">면적(㎡)</th><th class="n">면적(평)</th><th class="n">전용(㎡)</th><th class="n">세대</th><th class="n">층고</th><th class="n">정북 띄움</th></tr>
      ${fl.map((f) => `<tr><td><b>${esc(f.label)}</b></td><td>${esc(f.use)}${!f.counted && f.level > 0 ? ' <span class="mut xs">(용적률 제외)</span>' : ''}</td><td class="n">${f.areaM2.toFixed(1)}</td><td class="n">${toPy(f.areaM2).toFixed(1)}</td><td class="n">${f.exclM2 ? f.exclM2.toFixed(1) : '—'}</td><td class="n">${f.units || '—'}</td><td class="n">${f.level > 0 ? `${f.height.toFixed(1)}m` : '—'}</td><td class="n">${f.northGap != null ? `${f.northGap.toFixed(1)}m` : '—'}</td></tr>`).join('')}
      <tr class="tot"><td>합계</td><td></td><td class="n">${sc.totalM2.toFixed(1)}</td><td class="n">${toPy(sc.totalM2).toFixed(1)}</td><td class="n">${sc.floors.reduce((a, f) => a + f.exclM2, 0).toFixed(1)}</td><td class="n">${sc.units}</td><td></td><td></td></tr></table>
      <p class="xs mut" style="margin-top:4px">개략 계산 — 대지를 북쪽이 이웃 땅에 붙은 직사각형으로 보고 계산했습니다. 실제 배치·코어·전용률은 설계에서 확정합니다.</p></div>
  </div>`;
  return page(c, 'Building Overview', '설계 개요 · 층별 면적', body);
}

/* ───────────── 5. 단면 ───────────── */
function sectionPage(c: Ctx): string {
  const sc = c.sc!;
  const sIn = c.d.site!.scale;
  const above = sc.floors.filter((f) => f.level > 0);
  const below = sc.floors.filter((f) => f.level < 0);
  const H = Math.max(sc.height + 3, 12);
  const Bd = below.length * 3.5;
  const W = 175, Hh = 122; // mm 안의 SVG 좌표
  const D = sc.usedSunlight ? sIn.depthNS : Math.sqrt(Math.max(sc.buildingM2, 1)) * 1.3;
  const k = Math.min((W - 40) / (D + 4), (Hh - 14) / (H + Bd));
  const X = (m: number) => 24 + m * k;
  const gl = 6 + H * k;
  const Y = (h: number) => gl - h * k;
  const w0 = sc.usedSunlight ? Math.max(1, sIn.widthEW - sIn.sideGap) : Math.sqrt(Math.max(sc.buildingM2, 1));
  let bottom = 0;
  const blocks = above.map((f) => {
    const area = f.level === 1 && !f.counted ? sc.buildingM2 : f.areaM2;
    const depth = sc.usedSunlight ? Math.min(D - sIn.southGap - (f.northGap ?? 0), area / w0) : area / w0;
    const b = { x: sc.usedSunlight ? sIn.southGap : 2, w: Math.max(0, depth), y0: bottom, y1: f.top, f };
    bottom = f.top;
    return b;
  });
  const maxW = Math.max(...blocks.map((b) => b.w), 1);
  const env: string[] = [];
  if (sc.usedSunlight) for (let h = 0; h <= H + 0.01; h += 0.25) env.push(`${X(Math.max(0, D - northGapAt(Math.max(h, 0.01), sIn.region))).toFixed(2)},${Y(h).toFixed(2)}`);
  const svg = `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;height:100%" xmlns="http://www.w3.org/2000/svg" font-family="Pretendard,sans-serif">
    <rect x="0" y="${gl}" width="${W}" height="${Hh - gl}" fill="#f4f5f7"/>
    <line x1="10" y1="${gl}" x2="${W - 6}" y2="${gl}" stroke="#1b2433" stroke-width=".5"/>
    ${sc.usedSunlight ? `<line x1="${X(D)}" y1="${gl}" x2="${X(D)}" y2="6" stroke="#9aa3b2" stroke-width=".3" stroke-dasharray="1.5 1.5"/><polyline points="${env.join(' ')}" fill="none" stroke="#c2700a" stroke-width=".5" stroke-dasharray="2 1.2"/>
      <text x="12" y="5" font-size="3" fill="#c2700a">- - 정북 일조선 (${esc(sunlightText(sIn.region))}) · 오른쪽 세로 점선 = 정북 인접대지 경계</text>` : ''}
    ${blocks.map((b) => `<rect x="${X(b.x)}" y="${Y(b.y1)}" width="${b.w * k}" height="${(b.y1 - b.y0) * k}" fill="${b.f.counted ? '#e7eefb' : '#fff'}" stroke="${NAVY}" stroke-width=".55" ${b.f.counted ? '' : 'stroke-dasharray="1.4 1"'}/>
      <text x="${X(b.x) - 2}" y="${Y(b.y1) + (b.y1 - b.y0) * k / 2 + 1}" text-anchor="end" font-size="3.2" font-weight="700" fill="#1b2433">${esc(b.f.label)}</text>
      <text x="${X(b.x) + 2}" y="${Y(b.y1) + (b.y1 - b.y0) * k / 2 + 1}" font-size="2.5" fill="#4a5363">${esc(b.f.use)} · ${b.f.areaM2.toFixed(0)}㎡</text>`).join('')}
    ${below.map((f, i) => `<rect x="${X(sc.usedSunlight ? sIn.southGap : 2)}" y="${gl + i * 3.5 * k}" width="${maxW * k}" height="${3.5 * k}" fill="#fff" stroke="#6b7482" stroke-width=".45" stroke-dasharray="1.4 1"/><text x="${X(sc.usedSunlight ? sIn.southGap : 2) - 2}" y="${gl + (i + 0.6) * 3.5 * k}" text-anchor="end" font-size="3.2" font-weight="700" fill="#4a5363">${esc(f.label)}</text>`).join('')}
    <text x="12" y="${gl - 1.5}" font-size="2.8" fill="#6b7482">GL ±0</text>
    <text x="${X(0)}" y="${Hh - 2}" font-size="3" fill="#6b7482">← 남측 (도로)</text><text x="${W - 8}" y="${Hh - 2}" text-anchor="end" font-size="3" fill="#3b63b5" font-weight="700">북측 →</text>
  </svg>`;
  const body = `<div style="display:grid;grid-template-columns:1fr 62mm;gap:12px;flex:1;min-height:0">
    <div class="box" style="padding:4px">${svg}</div>
    <div class="sm">
      <div class="kpi" style="margin-bottom:6px"><span>최고 높이</span><b>${sc.height.toFixed(1)}m</b><i>1층 ${sIn.firstHeight}m · 기준층 ${sIn.floorHeight}m</i></div>
      <div class="kpi" style="margin-bottom:6px"><span>지상 / 지하</span><b>${sc.floorsAbove}층 / ${sIn.basements}층</b></div>
      <div class="kpi" style="margin-bottom:6px"><span>정북 일조</span><b style="font-size:13px">${sc.usedSunlight ? '반영' : '미반영'}</b><i>${esc(sc.usedSunlight ? sunlightText(sIn.region) : '대지 치수가 있어야 반영')}</i></div>
      <p class="xs mut">개념 단면 (남북 방향). 층별 용도·지하 구성은 가정이며 실제 단면은 설계에서 확정합니다.</p>
    </div></div>`;
  return page(c, 'Section', '단면 계획 (개략)', body);
}

/* ───────────── 6. 주변 시세 ───────────── */
function marketPage(c: Ctx): string {
  const m = c.d.market!;
  const gaps = marketGaps(c.d, m);
  const land = m.kinds.find((k) => k.kind === 'land');
  const v = (x: number | null | undefined) => (x == null ? '—' : Math.round(x).toLocaleString());
  const body = `<p class="sm mut" style="margin:-4px 0 7px">${esc(m.dong)} · 최근 ${m.months}개월 국토부 실거래가 (${esc(new Date(m.at).toLocaleDateString('ko-KR'))} 조회)${m.source === 'demo' ? ' · 체험판 가상 숫자' : ''} · 평당 만원 · 해제 거래 제외</p>
  <table><tr><th>종류</th><th class="n">거래 수</th><th class="n">평균</th><th class="n">중위</th><th class="n">최근 1년 최고가</th><th class="n">가장 최근</th><th>비고</th></tr>
  ${TRADE_KINDS.map((t) => m.kinds.find((k) => k.kind === t.id)).filter((k): k is NonNullable<typeof k> => !!k && k.count > 0).map((k) => `<tr><td><b>${esc(kindLabel(k.kind))}</b> <span class="mut xs">${esc(TRADE_KINDS.find((t) => t.id === k.kind)?.area ?? '')} 평당</span></td><td class="n">${k.count}</td><td class="n">${v(k.mean)}</td><td class="n">${v(k.median)}</td><td class="n"><b>${v(k.max12)}</b>${k.max12Ym ? ` <span class="mut xs">${esc(k.max12Ym)}</span>` : ''}</td><td class="n">${v(k.recent)}${k.recentYm ? ` <span class="mut xs">${esc(k.recentYm)}</span>` : ''}</td><td class="xs mut">${k.kind === 'land' ? `지목 '대' · 같은 용도지역 · 지분거래 제외${k.excluded ? ` (${k.excluded}건 제외)` : ''}` : k.kind === 'commercial' ? '건물면적 기준이라 참고용' : k.kind === 'presale' ? '신축 분양가에 가장 가까운 근거' : ''}</td></tr>`).join('')}
  </table>
  <h3 style="margin-top:10px">우리 숫자 vs 주변 시세</h3>
  <table><tr><th>항목</th><th class="n">우리 값</th><th class="n">비교 시세</th><th class="n">차이</th><th>참고</th></tr>
  ${gaps.map((g) => `<tr><td>${esc(g.label)}</td><td class="n">${v(g.ours)}</td><td class="n">${v(g.market)} <span class="mut xs">(${g.count}건)</span></td><td class="n ${g.gap == null ? '' : g.gap <= 0 ? 'ok' : g.gap <= 0.1 ? 'warn' : 'danger'}"><b>${gapText(g.gap)}</b></td><td class="xs mut">${esc(g.note)}</td></tr>`).join('')}
  </table>
  ${land && land.count === 0 && (land.excluded ?? 0) > 0 ? `<p class="sm warn" style="margin-top:6px">비교 조건(지목 대 · 같은 용도지역 · 지분 제외)에 맞는 토지 거래가 없습니다. 다른 지목·용도지역 거래 ${land.excluded}건은 땅값 판단에 맞지 않아 뺐습니다.</p>` : ''}
  <p class="xs mut" style="margin-top:6px">토지는 최근 1년 최고가를 비교 기준으로 씁니다 (보수적으로). 실거래는 계약 후 30일 안 신고라 최근 달은 덜 모였을 수 있습니다.</p>`;
  return page(c, 'Market', '주변 시세', body);
}

/* ───────────── 7. 사업수지표 (한 장: 수익률 → 수입 → 지출 → 손익 → 개요 → 규모 검토) ───────────── */
function proformaPage(c: Ctx, standalone = false): string {
  const { d, r, s, sc } = c;
  const j = judge(r.margin, s);
  const tone = j.tone === 'neutral' ? 'note' : j.tone;
  const target = s.target ?? DEFAULT_TARGET;
  const ml = maxLandFor(d, target / 100);
  const product = productOf(d);
  type Row = { h: string; title?: string };
  const tr = (a: string, f: string, v: number | string, cls = '') => `<tr class="${cls}"><td>${a}</td><td class="xs mut">${f}</td><td class="n">${typeof v === 'number' ? won(v) : v}</td></tr>`;
  // Ⅰ. 수입
  const rev: string[] = [];
  if (r.lh) {
    rev.push(tr('토지 감정가', r.lh.appraisalAuto ? '토지 매입가와 같게' : '직접 입력', r.lh.appraisal));
    rev.push(tr('건물 공사비', `평당 ${won(r.lh.buildPerPy)} × ${r.lh.housingPy.toFixed(1)}평`, r.lh.construction));
    rev.push(tr('설계·감리', '주택 부분', r.lh.design));
    rev.push(tr('기타공사비 · 간접비', `${r.lh.rates.etc}% · ${r.lh.rates.indirect}%`, r.lh.etc + r.lh.indirect));
    rev.push(tr('건설자금이자', `× ${100 - r.lh.rates.lhPay}% × ${r.lh.rates.rate}% × ${d.months}개월 ÷ 2`, r.lh.interest));
    d.rows.filter(rowIsRetail).forEach((x) => rev.push(tr(`${esc(x.kind)} (분양)`, esc(x.type), rowRevenue(x))));
  } else {
    d.rows.forEach((x) => {
      const f = x.priceMode === 'unit' ? `${x.count}${rowIsRetail(x) ? '개' : '세대'} × 호당 ${won(x.price)}`
        : x.priceMode === 'excl' ? `전용 ${toPy(x.exclusiveM2).toFixed(1)}평 × ${won(x.price)} = 호당 ${won(rowUnitPrice(x))} × ${x.count}세대`
        : `공급 ${toPy(x.supplyM2).toFixed(1)}평 × ${won(x.price)} × ${x.count}${rowIsRetail(x) ? '개' : '세대'}`;
      rev.push(tr(`${esc(x.kind)} ${esc(x.type)}`, f, rowRevenue(x)));
    });
    if (d.revenueOverride != null && d.revenueOverride > 0) rev.push(tr('매출 합계 (직접 입력)', '', d.revenueOverride));
  }
  if (r.vat > 0) rev.push(tr('부가세 (건물분)', '× 10/110', `− ${won(r.vat)}`));
  rev.push(tr('매출 합계 (A)', '', r.revenue, 'tot'));
  // Ⅱ. 지출
  const cost: string[] = [];
  d.groups.forEach((g, gi) => {
    const gr = r.groups[gi];
    const items = g.items.map((it, ii) => ({ it, res: gr.items[ii] })).filter((x) => x.it.on !== false && (x.res?.amount ?? 0) !== 0);
    if (!items.length) return;
    cost.push(tr(esc(g.name), '', gr.total, 'sub'));
    items.forEach((x) => cost.push(tr(`<span style="padding-left:8px">${esc(x.it.name)}</span>`, esc(x.res?.formula ?? ''), x.res?.amount ?? 0)));
  });
  cost.push(tr('지출 합계 (B)', '', r.cost, 'tot'));
  // Ⅲ. 손익
  const pl = [
    tr('매출 (A)', '부가세 제외', r.revenue), tr('지출 (B)', '총사업비', r.cost),
    tr('사업이익 (A − B)', '', `<span class="${r.profit < 0 ? 'danger' : ''}">${won(r.profit)}</span>`, 'tot'),
    tr('매출 대비 수익률', '', `<b>${pct(r.margin)}</b>`), tr('총사업비 대비', '', pct(r.costReturn)),
    ...(r.companyProfit != null ? [tr('회사 전체 이익 (시행+시공)', '', r.companyProfit)] : []),
    tr(`목표 ${target}% 최대 토지가`, r.landPy && ml != null ? `평당 ${Math.round(ml / r.landPy / 10).toLocaleString()}만원` : '', ml == null ? '-' : won(ml)),
  ];
  // 수입·지출·손익을 두 단으로 흘린다 (한 장에 맞추기)
  const blocks: { title: string; rows: string[] }[] = [{ title: 'Ⅰ. 수입', rows: rev }, { title: 'Ⅱ. 지출', rows: cost }, { title: 'Ⅲ. 손익', rows: pl }];
  const total = blocks.reduce((a, b) => a + b.rows.length + 2, 0);
  const cap = Math.ceil(total / 2);
  const cols: Row[][] = [[], []];
  let ci = 0, used = 0;
  for (const b of blocks) {
    let cont = false;
    let i = 0;
    while (i < b.rows.length) {
      if (used + 3 > cap && ci === 0) { ci = 1; used = 0; cont = i > 0; }
      cols[ci].push({ h: '', title: `${b.title}${cont ? ' (계속)' : ''}` });
      used += 2;
      const room = ci === 0 ? Math.max(1, cap - used) : b.rows.length;
      const take = b.rows.slice(i, i + room);
      take.forEach((h) => cols[ci].push({ h }));
      used += take.length; i += take.length;
      cont = true;
    }
  }
  const col = (rows: Row[]) => {
    let out = '', open = false;
    for (const x of rows) {
      if (x.title) { if (open) out += '</table>'; out += `<h3 style="margin-top:${out ? 7 : 0}px">${esc(x.title)}</h3><table>`; open = true; }
      else out += x.h;
    }
    return out + (open ? '</table>' : '');
  };
  // Ⅳ. 개요 · Ⅴ. 규모 검토
  const sIn = d.site?.scale;
  const ov: [string, string][] = [
    ['대지위치', c.addr], ['용도지역', d.zoning || '-'], ['사업 유형', `${productLabel(product)}${isLhProduct(product) ? ' (LH 매입약정 기준)' : ''}`],
    ['토지 매입가', r.land ? `${won(r.land)}${r.landPy ? ` · 평당 ${Math.round(r.land / r.landPy / 10).toLocaleString()}만원` : ''}` : '-'],
    ['공사비 · 기간', `평당 ${(() => { const b = d.groups.find((g) => g.isConstruction)?.items.find((i) => i.key === 'build'); return b ? Math.round(Number(b.value) / 10).toLocaleString() : '-'; })()}만원 · ${d.months}개월`],
    ['대출 · 금리', `${won(r.loan)} · ${d.finance?.rate ?? 8}%`],
  ];
  const sv: [string, string][] = sc && sIn ? [
    ['대지면적', `${m2(sIn.landM2)} (${py(sIn.landM2)})`], ['제척부지', sIn.lossM2 ? `${m2(sIn.lossM2)} (${py(sIn.lossM2)})` : '없음'], ['실사용 대지', `${m2(sc.netLandM2)} (${py(sc.netLandM2)})`],
    ['건폐율 / 용적률', `${sc.appliedCov.toFixed(1)}% / ${sc.appliedFar.toFixed(1)}%`], ['건축면적', `${m2(sc.buildingM2)} (${py(sc.buildingM2)})`],
    ['지상 / 지하 연면적', `${py(sc.aboveM2)} / ${py(sc.belowM2)}`], ['전체 연면적', `${m2(sc.totalM2)} (${py(sc.totalM2)})`],
    ['규모', `지하 ${sIn.basements}층 / 지상 ${sc.floorsAbove}층`], ['세대수 · 주차', `${sc.units}세대 · ${sc.parkingNeed}대`],
  ] : [
    ['대지면적', `${m2(d.landM2)} (${py(d.landM2)})`], ['건폐율 / 용적률', `${d.coverage}% / ${d.far}%`], ['연면적', `${m2(r.gfaM2)} (${r.gfaPy.toFixed(1)}평)`], ['규모', d.scale || '-'], ['세대수 · 주차', `${r.units}세대 · ${d.parking}대`],
  ];
  const kv = (rows: [string, string][]) => `<table>${rows.map(([k, v]) => `<tr><th style="width:24mm">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`;
  const body = `${standalone ? `<p class="sm mut" style="margin:-4px 0 6px">${esc(productLabel(product))} · 단위 천원</p>` : '<p class="sm mut" style="margin:-4px 0 6px">단위 천원</p>'}
  <div class="g4" style="margin-bottom:7px">
    <div class="kpi"><span>수익률 (매출 대비)</span><b class="${tone}">${pct(r.margin)}</b><i>${esc(j.label)} · 총사업비 대비 ${pct(r.costReturn)}</i></div>
    <div class="kpi"><span>매출 (A)</span><b>${eok(r.revenue)}</b><i>${won(r.revenue)}천원</i></div>
    <div class="kpi"><span>지출 (B)</span><b>${eok(r.cost)}</b><i>${won(r.cost)}천원</i></div>
    <div class="kpi"><span>사업이익 (A − B)</span><b class="${r.profit < 0 ? 'danger' : ''}">${eok(r.profit)}</b><i>${won(r.profit)}천원</i></div>
  </div>
  <div class="cmp" style="display:grid;grid-template-columns:1fr 1fr 74mm;gap:10px">
    <div>${col(cols[0])}</div>
    <div>${col(cols[1])}</div>
    <div><h3>Ⅳ. 개요</h3>${kv(ov)}<h3 style="margin-top:7px">Ⅴ. 규모 검토</h3>${kv(sv)}</div>
  </div>`;
  return page(c, 'Pro Forma', '사업수지 분석표', body);
}

/* ───────────── 8. 가정 · 출처 ───────────── */
function assumptionsPage(c: Ctx, o: ReportOpts): string {
  const { d } = c;
  const land = d.site?.land;
  const sIn = d.site?.scale;
  const src: string[] = [
    land ? `토지 정보: ${land.source === 'demo' ? '체험판 예시 (가상의 값)' : `브이월드 공공데이터 (${new Date(land.fetchedAt).toLocaleDateString('ko-KR')} 조회)`} — 용도지역·지목·면적·공시지가·토지이용계획` : '토지 정보: 직접 입력',
    d.market ? `주변 시세: 국토부 실거래가 (공공데이터포털, ${new Date(d.market.at).toLocaleDateString('ko-KR')} 조회, 최근 ${d.market.months}개월)` : '주변 시세: 조회 안 함',
    '법·조례: 법제처 국가법령정보 원문 대조 (매주 개정 여부 자동 확인)',
  ];
  const assume: string[] = sIn ? [
    `건물 용도 ${USE_LABEL[sIn.use]} · 세대 평균 전용 ${sIn.unitM2}㎡ · 전용률 ${sIn.efficiency}% · 1층 ${sIn.firstHeight}m / 기준층 ${sIn.floorHeight}m`,
    `1층 ${sIn.firstFloor === 'piloti' ? '필로티 주차' : sIn.firstFloor === 'retail' ? '근린생활시설' : '주거'} · 지하 ${sIn.basements}층 (대지의 ${sIn.basementRatio}%)`,
    '대지는 북쪽이 이웃 땅에 붙은 직사각형으로 보고 계산 (실제 형상·도로 조건은 설계에서 확인)',
  ] : [];
  const build = d.groups.find((g) => g.isConstruction)?.items.find((i) => i.key === 'build');
  assume.push(`공사비 평당 ${build ? Math.round(Number(build.value) / 10).toLocaleString() : '-'}만원 × 연면적(지상+지하) · 공사기간 ${d.months}개월 · 대출금리 ${d.finance?.rate ?? 8}% · PF 이자는 대출금의 평균 60%에 이자가 붙는다고 봄`);
  if (productOf(d) === 'lh') assume.push('LH 매입가 = 토지 감정가 + 건물값 (공사비 + 설계·감리 + 기타공사비 5.4% + 간접비 2.4% + 건설자금이자). 조정률 미반영 개략. 근생은 LH 매입에서 제외');
  const used = ['zone_limits', 'seoul_far_temp', 'sunlight', 'parking_house', 'parking_officetel', 'parking_retail', 'elevator', 'landscape', 'acq_tax', 'preserve_tax', ...(productOf(d) === 'lh' ? ['lh_build'] : [])];
  const body = `<div class="g2">
    <div><h3>계산 가정</h3><ul style="margin:0 0 8px;padding-left:15px" class="sm">${assume.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <h3>자료 출처</h3><ul style="margin:0 0 8px;padding-left:15px" class="sm">${src.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <h3>이 보고서</h3><p class="sm">작성 ${esc(o.author)} · ${esc(c.date)} · ${esc(c.docNo)}<br>정해진 공식으로 계산한 개략 검토입니다. 단가·요율·토지가는 담당자가 넣은 값이며, 인허가·실시설계는 건축사사무소 검토가 필요합니다.</p></div>
    <div><h3>적용한 법·조례 기준</h3><table class="xs"><tr><th>항목</th><th>적용 값</th><th>근거</th><th>확인일</th></tr>
      ${used.map((id) => LAW_RULES.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x).map((x) => `<tr><td><b>${esc(x.title)}</b></td><td>${esc(ruleText(x.id))}</td><td class="mut">${esc(x.basis)}</td><td class="n">${esc(ruleChecked(x.id))}</td></tr>`).join('')}
    </table></div></div>`;
  return page(c, 'Assumptions & Sources', '가정 · 출처', body);
}
