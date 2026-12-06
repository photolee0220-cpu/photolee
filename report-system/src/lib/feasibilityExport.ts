import { triggerDownload } from './fileTypes';
import { computeScale, SOURCE_LABEL, USE_LABEL } from './siteScale';
import { gapText, kindLabel, marketGaps } from './market';
import { COST_BASIS, PROJECT_STATUS, REVENUE_MODE, calc, maxLandFor, rowRevenue, sensitivity, toPy, type FeasibilityProject, type FeasibilitySettings } from './feasibility';

/** 사업성 검토 내보내기: 엑셀 수지표 · 인쇄용 1장 요약 (금액 단위 천원) */

const won = (v: number) => Math.round(v).toLocaleString('ko-KR');
const pct = (v: number | null) => (v == null ? '-' : `${(v * 100).toFixed(2)}%`);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const STEPS = [-0.1, -0.05, 0, 0.05, 0.1];
const stepLabel = (s: number) => (s === 0 ? '현재' : `${s > 0 ? '+' : ''}${Math.round(s * 100)}%`);

export const judge = (margin: number | null, s: Pick<FeasibilitySettings, 'good' | 'low'>) =>
  margin == null ? { label: '매출 입력 필요', tone: 'neutral' as const }
    : margin * 100 >= s.good ? { label: '사업성 양호', tone: 'ok' as const }
      : margin * 100 >= s.low ? { label: '검토 필요', tone: 'warn' as const }
        : { label: '사업성 부족', tone: 'danger' as const };

export async function exportFeasibilityExcel(p: FeasibilityProject, s: FeasibilitySettings) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = '사닥다리 업무보고 시스템';
  const ws = wb.addWorksheet('수지표', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 16 }, { width: 26 }, { width: 18 }, { width: 46 }, { width: 18 }, { width: 10 }];
  const d = p.data;
  const r = calc(d, { constructionMarginPct: s.constructionMarginPct ?? null });
  const thin = { style: 'thin' as const, color: { argb: 'FFB8BDB6' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const head = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFE8ECE7' } };
  const sub = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFF4F6F3' } };
  const add = (vals: (string | number | null)[], o: { bold?: boolean; fill?: typeof head; num?: number[] } = {}) => {
    const row = ws.addRow(vals);
    row.eachCell({ includeEmpty: true }, (c, i) => {
      if (i > vals.length) return;
      c.border = border;
      c.font = { name: '맑은 고딕', size: 10, bold: !!o.bold };
      if (o.fill) c.fill = o.fill;
      if (o.num?.includes(i)) { if (typeof c.value === 'number') c.value = Math.round(c.value); c.numFmt = '#,##0'; c.alignment = { horizontal: 'right' }; }
      else c.alignment = { vertical: 'middle', wrapText: true };
    });
    return row;
  };

  const title = ws.addRow([`사업수지 분석표 — ${p.name}`]);
  title.font = { name: '맑은 고딕', size: 15, bold: true };
  ws.mergeCells(title.number, 1, title.number, 6);
  ws.addRow([`작성 ${new Date().toLocaleDateString('ko-KR')} · 상태 ${PROJECT_STATUS.find((x) => x.id === p.status)?.label ?? ''} · 단위: 천원`]).font = { name: '맑은 고딕', size: 9, color: { argb: 'FF6B7380' } };
  ws.addRow([]);

  add(['사업 개요', '', '', '', '', ''], { bold: true, fill: head });
  const ov: [string, string][] = [
    ['소재지', d.address], ['용도지역', d.zoning],
    ['대지면적', `${d.landM2.toLocaleString()}㎡ (${toPy(d.landM2).toFixed(2)}평)`],
    ['건폐율 / 용적률', `${d.coverage}% / ${d.far}%`],
    ['연면적', `지상 ${d.aboveM2.toLocaleString()}㎡ + 지하 ${d.belowM2.toLocaleString()}㎡ = ${r.gfaM2.toLocaleString()}㎡ (${r.gfaPy.toFixed(2)}평)`],
    ['규모 / 주차', `${d.scale} / ${d.parking}대`], ['세대수 / 사업기간', `${r.units}세대 / ${d.months}개월`],
  ];
  ov.forEach(([k, v]) => { const row = add([k, v, '', '', '', '']); ws.mergeCells(row.number, 2, row.number, 6); });
  ws.addRow([]);

  add(['매출', REVENUE_MODE.find((m) => m.id === d.mode)?.label ?? '', '', '', '', ''], { bold: true, fill: head });
  add(['구분', '타입 (전용/공급㎡)', '세대수', '단가 기준', '금액', ''], { bold: true, fill: sub });
  d.rows.forEach((x) => add([x.kind, `${x.type} (${x.exclusiveM2}/${x.supplyM2})`, x.count, x.priceMode === 'unit' ? `호당 ${won(x.price)}` : `분양평당 ${won(x.price)}`, rowRevenue(x), ''], { num: [3, 5] }));
  if (d.revenueOverride != null && d.revenueOverride > 0) add(['매출 직접 입력', '감정가 총액 등', '', `표 합계 ${won(r.rowRevenue)}`, d.revenueOverride, ''], { num: [5] });
  if (r.vat > 0) add(['부가세 (건물분 10%)', `과세 분양가 ${won(r.taxableRevenue)} × 건물분 ${Math.round(r.buildingRatio * 100)}% × 10/110`, '', '', -r.vat, ''], { num: [5] });
  add(['매출 합계 (부가세 제외)', '', r.units, '', r.revenue, ''], { bold: true, fill: sub, num: [3, 5] });
  ws.addRow([]);

  add(['지출', '', '', '', '', ''], { bold: true, fill: head });
  add(['구분', '항목', '계산 기준', '산출 근거', '금액', '비율'], { bold: true, fill: sub });
  d.groups.forEach((g, gi) => {
    const gr = r.groups[gi];
    g.items.forEach((it, ii) => add([ii === 0 ? g.name : '', it.name, COST_BASIS.find((b) => b.id === it.basis)?.label ?? '', gr.items[ii].formula + (it.note ? ` · ${it.note}` : ''), gr.items[ii].amount, r.cost ? `${((gr.items[ii].amount / r.cost) * 100).toFixed(1)}%` : ''], { num: [5] }));
    add(['', `${g.name} 소계`, '', '', gr.total, r.cost ? `${((gr.total / r.cost) * 100).toFixed(1)}%` : ''], { bold: true, fill: sub, num: [5] });
  });
  add(['지출 합계', '', '', '', r.cost, '100%'], { bold: true, fill: head, num: [5] });
  ws.addRow([]);

  add(['손익', '', '', '', '', ''], { bold: true, fill: head });
  add(['매출', '', '', '', r.revenue, ''], { num: [5] });
  add(['지출', '', '', '', r.cost, ''], { num: [5] });
  add(['사업이익 (시행)', '', '', judge(r.margin, s).label, r.profit, pct(r.margin)], { bold: true, fill: sub, num: [5] });
  add(['매출 대비 / 총사업비 대비 / 자기자본 대비', '', '', `${pct(r.margin)} / ${pct(r.costReturn)} / ${pct(r.roe)}`, null, ''], {});
  add(['자기자본', `토지비의 ${d.finance?.equityPct ?? 20}%`, '', '', r.equity, ''], { num: [5] });
  if (r.constructionProfit != null) add([`시공이익 (공사비 ${s.constructionMarginPct}%)`, '', '', '', r.constructionProfit, ''], { num: [5] });
  if (r.companyProfit != null) add(['회사 전체 이익 (시행 + 시공)', '', '', '', r.companyProfit, ''], { bold: true, fill: sub, num: [5] });
  const ml = maxLandFor(d, s.good / 100);
  if (ml != null) add([`수익률 ${s.good}% 토지가`, '이 값 이하로 사면 목표 수익률', '', `현재 ${won(r.land)}`, ml, ''], { num: [5] });
  ws.addRow([]);

  add(['민감도 (수익률)', '', '', '', '', ''], { bold: true, fill: head });
  add(['공사비 ↓ / 토지비 →', ...STEPS.map((x) => `토지비 ${stepLabel(x)}`)], { bold: true, fill: sub });
  sensitivity(d, STEPS).forEach((row, i) => add([`공사비 ${stepLabel(STEPS[i])}`, ...row.map(pct)]));

  if (d.site) {
    const sc = computeScale(d.site.scale);
    const w2 = wb.addWorksheet('규모검토', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    w2.columns = [{ width: 16 }, { width: 30 }, { width: 14 }, { width: 14 }, { width: 10 }, { width: 50 }];
    const t2 = w2.addRow([`규모 검토 (개략) — ${d.site.land?.address ?? d.address}`]);
    t2.font = { name: '맑은 고딕', size: 14, bold: true };
    w2.addRow([`용도지역 ${d.site.scale.zoning} · 대지 ${d.site.scale.landM2}㎡ · ${USE_LABEL[d.site.scale.use]} · 사전 검토용 개략 계산 (인허가·실시설계는 건축사 검토 필요)`]).font = { name: '맑은 고딕', size: 9, color: { argb: 'FF6B7380' } };
    w2.addRow([]);
    const hr = w2.addRow(['층', '용도', '면적(㎡)', '면적(평)', '세대', '비고']);
    hr.font = { name: '맑은 고딕', size: 10, bold: true };
    [...sc.floors].reverse().forEach((f) => w2.addRow([f.label, f.use, Math.round(f.areaM2 * 10) / 10, Math.round(toPy(f.areaM2) * 10) / 10, f.units || '', `${f.counted ? '' : '용적률 제외'}${f.northGap != null ? ` 정북 띄움 ${f.northGap.toFixed(1)}m` : ''}`.trim()]));
    const tot = w2.addRow(['합계', `지상 ${sc.floorsAbove}층 / 지하 ${d.site.scale.basements}층`, Math.round(sc.totalM2 * 10) / 10, Math.round(toPy(sc.totalM2) * 10) / 10, sc.units, `용적률 ${sc.appliedFar.toFixed(1)}% · 건폐율 ${sc.appliedCov.toFixed(1)}%`]);
    tot.font = { name: '맑은 고딕', size: 10, bold: true };
    w2.addRow([]);
    w2.addRow(['법규 검토', '값', '', '', '출처', '근거']).font = { name: '맑은 고딕', size: 10, bold: true };
    sc.checks.forEach((c) => w2.addRow([c.item, c.value, '', '', SOURCE_LABEL[c.source], c.rule]));
    (d.site.land?.plans ?? []).forEach((pl) => w2.addRow(['토지이용계획', pl, '', '', SOURCE_LABEL.check, '결정 내용 확인 필요']));
  }

  if (d.market) {
    const w3 = wb.addWorksheet('주변시세');
    w3.columns = [{ width: 30 }, { width: 16 }, { width: 16 }, { width: 10 }, { width: 12 }, { width: 40 }];
    w3.addRow([`주변 실거래 시세 — ${d.market.dong} · 최근 ${d.market.months}개월 · ${d.market.source === 'demo' ? '체험판 가상 숫자' : '국토부 실거래가'} (${new Date(d.market.at).toLocaleDateString('ko-KR')} 조회)`]).font = { name: '맑은 고딕', size: 12, bold: true };
    w3.addRow([]);
    w3.addRow(['종류', '중위 평당(만원)', '중간50% 범위', '거래 수']).font = { name: '맑은 고딕', size: 10, bold: true };
    d.market.kinds.forEach((k) => w3.addRow([kindLabel(k.kind), k.median == null ? '' : Math.round(k.median), k.p25 == null ? '' : `${Math.round(k.p25)}~${Math.round(k.p75 ?? 0)}`, k.count]));
    w3.addRow([]);
    w3.addRow(['우리 값 vs 주변 시세', '우리 값(만원/평)', '주변 중위', '차이', '거래 수', '참고']).font = { name: '맑은 고딕', size: 10, bold: true };
    marketGaps(d, d.market).forEach((g) => w3.addRow([g.label, g.ours == null ? '' : Math.round(g.ours), g.market == null ? '' : Math.round(g.market), gapText(g.gap), g.count, g.note]));
  }

  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  triggerDownload(url, `사업수지_${p.name.replace(/[\\/:*?"<>|]/g, '_')}.xlsx`);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** 대표님 보고용 1장 요약 */
export function feasibilitySummaryHtml(p: FeasibilityProject, s: FeasibilitySettings, byName: (id: string) => string): string {
  const d = p.data;
  const r = calc(d, { constructionMarginPct: s.constructionMarginPct ?? null });
  const j = judge(r.margin, s);
  const ml = maxLandFor(d, s.good / 100);
  const grid = sensitivity(d, STEPS);
  const color = { ok: '#1f8a5b', warn: '#b45309', danger: '#c81e1e', neutral: '#6b7380' }[j.tone];
  const cell = (m: number | null) => `<td style="text-align:right;${m == null ? '' : m * 100 >= s.good ? 'color:#1f8a5b;font-weight:700' : m * 100 >= s.low ? 'color:#b45309' : 'color:#c81e1e'}">${pct(m)}</td>`;
  const last = p.versions[p.versions.length - 1];
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>사업성 검토 요약 — ${esc(p.name)}</title><style>
    body{font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#1d2430;max-width:760px;margin:28px auto;padding:0 24px;line-height:1.5;font-size:13px}
    h1{font-size:20px;margin:0}h2{font-size:14px;margin:18px 0 6px;border-bottom:2px solid #1d2430;padding-bottom:3px}
    .mut{color:#6b7380;font-size:12px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d6dad3;padding:4px 7px;font-size:12.5px}th{background:#eef1ec;text-align:left}
    .kpi{display:flex;gap:8px;margin-top:10px}.kpi div{flex:1;background:#f4f7fb;border-radius:8px;padding:8px 10px}.kpi b{display:block;font-size:16px}
    .num{text-align:right}@media print{body{margin:0}}
  </style></head><body>
    <h1>${esc(p.name)}</h1>
    <p class="mut">${esc(d.address)} · ${esc(d.zoning)} · ${esc(REVENUE_MODE.find((m) => m.id === d.mode)?.label ?? '')} · 단위 천원 · ${new Date().toLocaleDateString('ko-KR')}${last ? ` · 마지막 기록 ${esc(byName(last.by))}` : ''}</p>
    <div class="kpi">
      <div>매출<b>${won(r.revenue)}</b></div><div>지출<b>${won(r.cost)}</b></div><div>사업이익<b>${won(r.profit)}</b></div>
      <div>수익률<b style="color:${color}">${pct(r.margin)}</b><span style="color:${color};font-weight:700">${j.label}</span></div>
    </div>
    <p class="mut" style="margin-top:6px">총사업비 대비 ${pct(r.costReturn)} · 자기자본 대비 ${pct(r.roe)} (자기자본 ${won(r.equity)})${r.vat > 0 ? ` · 매출은 부가세 ${won(r.vat)} 제외` : ''}${r.companyProfit != null ? ` · <b>회사 전체 이익(시행+시공) ${won(r.companyProfit)}</b>` : ''}</p>
    <h2>사업 개요</h2>
    <table><tr><th>대지</th><td>${d.landM2.toLocaleString()}㎡ (${r.landPy.toFixed(1)}평)</td><th>연면적</th><td>${r.gfaM2.toLocaleString()}㎡ (${r.gfaPy.toFixed(1)}평)</td></tr>
    <tr><th>건폐율/용적률</th><td>${d.coverage}% / ${d.far}%</td><th>규모</th><td>${esc(d.scale)}</td></tr>
    <tr><th>세대수</th><td>${r.units}세대</td><th>사업기간</th><td>${d.months}개월</td></tr></table>
    ${d.site ? (() => { const sc = computeScale(d.site.scale); return `<h2>규모 검토 (개략)</h2><p>${esc(d.site.scale.zoning)} · 지하 ${d.site.scale.basements}층 / 지상 ${sc.floorsAbove}층 · 연면적 ${Math.round(sc.totalM2).toLocaleString()}㎡ · ${esc(USE_LABEL[d.site.scale.use])} ${sc.units}세대 · 용적률 ${sc.appliedFar.toFixed(1)}% · 주차 필요 ${sc.parkingNeed}대${d.site.land?.officialPrice ? ` · 공시지가 ${d.site.land.officialPrice.toLocaleString()}원/㎡` : ''}</p>${(d.site.land?.plans ?? []).length ? `<p class="mut">토지이용계획: ${esc(d.site.land!.plans.join(' · '))} (확인 필요)</p>` : ''}`; })() : ''}
    ${d.market ? `<h2>주변 시세 비교 (${esc(d.market.dong)} · 최근 ${d.market.months}개월 실거래)</h2><table><tr><th>항목</th><th class="num">우리 값(만원/평)</th><th class="num">주변 중위</th><th class="num">차이</th></tr>${marketGaps(d, d.market).filter((g) => g.ours != null).map((g) => `<tr><td>${esc(g.label)}</td><td class="num">${Math.round(g.ours!).toLocaleString()}</td><td class="num">${g.market == null ? '-' : Math.round(g.market).toLocaleString()} <span class="mut">(${g.count}건)</span></td><td class="num" style="font-weight:700;color:${g.gap == null ? '#6b7380' : g.gap <= 0 ? '#1f8a5b' : g.gap <= 0.1 ? '#b45309' : '#c81e1e'}">${gapText(g.gap)}</td></tr>`).join('')}</table>${d.market.source === 'demo' ? '<p class="mut">체험판 가상 숫자</p>' : ''}` : ''}
    <h2>지출 구성</h2>
    <table><tr><th>구분</th><th class="num">금액</th><th class="num">비율</th></tr>
    ${r.groups.map((g) => `<tr><td>${esc(g.name)}</td><td class="num">${won(g.total)}</td><td class="num">${r.cost ? ((g.total / r.cost) * 100).toFixed(1) : '0'}%</td></tr>`).join('')}
    <tr><th>합계</th><th class="num">${won(r.cost)}</th><th class="num">100%</th></tr></table>
    <h2>토지가 판단</h2>
    <p>현재 토지매입비 <b>${won(r.land)}</b>${ml != null ? ` · 수익률 ${s.good}%가 되는 최대 토지가 <b>${won(ml)}</b> (${ml >= r.land ? `여유 ${won(ml - r.land)}` : `초과 ${won(r.land - ml)}`})` : ''}</p>
    <h2>민감도 (수익률)</h2>
    <table><tr><th>공사비 ↓ / 토지비 →</th>${STEPS.map((x) => `<th class="num">${stepLabel(x)}</th>`).join('')}</tr>
    ${grid.map((row, i) => `<tr><th>${stepLabel(STEPS[i])}</th>${row.map(cell).join('')}</tr>`).join('')}</table>
    ${p.memo ? `<h2>메모</h2><p>${esc(p.memo).replace(/\n/g, '<br>')}</p>` : ''}
    <p class="mut" style="margin-top:18px">※ 정해진 공식으로 계산한 개략 검토입니다. 단가·요율은 담당자가 입력한 값입니다. 판정 기준: ${s.good}% 이상 양호 · ${s.low}% 미만 부족.</p>
  </body></html>`;
}
