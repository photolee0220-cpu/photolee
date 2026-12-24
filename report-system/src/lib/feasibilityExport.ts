import { triggerDownload } from './fileTypes';
import { computeScale, SOURCE_LABEL, USE_LABEL } from './siteScale';
import { gapText, kindLabel, marketGaps } from './market';
import { COST_BASIS, DEFAULT_TARGET, ROLE_LABEL, isLhProduct, itemApplies, itemEdited, itemRole, PROJECT_STATUS, calc, maxLandFor, productLabel, productOf, rowRevenue, rowUnitPrice, toPy, type FeasibilityProject, type FeasibilitySettings } from './feasibility';

/** 사업성 검토 내보내기: 엑셀 수지표 · 인쇄용 1장 요약 (금액 단위 천원) */

const won = (v: number) => Math.round(v).toLocaleString('ko-KR');
const pct = (v: number | null) => (v == null ? '-' : `${(v * 100).toFixed(2)}%`);

export const judge = (margin: number | null, s: Pick<FeasibilitySettings, 'good' | 'low'>) =>
  margin == null ? { label: '매출 입력 필요', tone: 'neutral' as const }
    : margin * 100 >= s.good ? { label: '사업성 양호', tone: 'ok' as const }
      : margin * 100 >= s.low ? { label: '검토 필요', tone: 'warn' as const }
        : { label: '사업성 부족', tone: 'danger' as const };

export async function exportFeasibilityExcel(p: FeasibilityProject, s: FeasibilitySettings) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SD오피스 · 사닥다리종합건설';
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

  // 수익률 → 수입 → 지출 → 손익 → 개요 → 규모 검토 (시행부서 수지분석표 순서)
  add(['수익률', pct(r.margin), judge(r.margin, s).label, `매출 ${won(r.revenue)} · 지출 ${won(r.cost)} · 사업이익 ${won(r.profit)}`, r.profit, `총사업비 대비 ${pct(r.costReturn)}`], { bold: true, fill: head, num: [5] });
  ws.addRow([]);

  add(['Ⅰ. 수입', `${productLabel(productOf(d))}${isLhProduct(productOf(d)) ? ' (LH 매입약정 기준)' : ''}`, '', '', '', ''], { bold: true, fill: head });
  if (r.lh) {
    add(['LH 매입가 (자동)', '토지 감정가 + 건물값', '', '', '', ''], { bold: true, fill: sub });
    add(['토지 감정가', r.lh.appraisalAuto ? '토지 매입가와 같게' : '직접 입력', '', '', r.lh.appraisal, ''], { num: [5] });
    add(['건물 공사비', `평당 ${won(r.lh.buildPerPy)} × 주택 ${r.lh.housingPy.toFixed(1)}평`, '', '', r.lh.construction, ''], { num: [5] });
    add(['설계·감리', '주택 부분', '', '', r.lh.design, ''], { num: [5] });
    add(['기타공사비', `${r.lh.rates.etc}%`, '', '', r.lh.etc, ''], { num: [5] });
    add(['건설간접비', `${r.lh.rates.indirect}%`, '', '', r.lh.indirect, ''], { num: [5] });
    add(['건설자금이자', `(공사비+간접비) × ${100 - r.lh.rates.lhPay}% × ${r.lh.rates.rate}% × ${d.months}개월/12 ÷ 2`, '', '', r.lh.interest, ''], { num: [5] });
  }
  add(['구분', '타입 (전용/공급㎡)', '세대수', '단가 기준', '금액', ''], { bold: true, fill: sub });
  d.rows.forEach((x) => add([x.kind, `${x.type} (전용 ${x.exclusiveM2}㎡·${toPy(x.exclusiveM2).toFixed(1)}평 / 공급 ${x.supplyM2}㎡·${toPy(x.supplyM2).toFixed(1)}평)`, x.count, x.priceMode === 'unit' ? `호당 ${won(x.price)}` : x.priceMode === 'excl' ? `전용평당 ${won(x.price)} → 호당 ${won(rowUnitPrice(x))}` : `분양평당 ${won(x.price)}`, rowRevenue(x), ''], { num: [3, 5] }));
  if (d.revenueOverride != null && d.revenueOverride > 0) add(['매출 직접 입력', '감정가 총액 등', '', `표 합계 ${won(r.rowRevenue)}`, d.revenueOverride, ''], { num: [5] });
  if (r.vat > 0) add(['부가세 (건물분 10%)', `과세 분양가 ${won(r.taxableRevenue)} × 건물분 ${Math.round(r.buildingRatio * 100)}% × 10/110`, '', '', -r.vat, ''], { num: [5] });
  add(['매출 합계 (부가세 제외)', '', r.units, '', r.revenue, ''], { bold: true, fill: sub, num: [3, 5] });
  ws.addRow([]);

  add(['Ⅱ. 지출', '', '', '', '', ''], { bold: true, fill: head });
  const yellow = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFF2CC' } };
  const blue = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFDDEBF7' } };
  const violet = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFEDE7F6' } };
  const lg = ws.addRow(['칸 구분', '노란색 = 직접 넣는 값', '파란색 = 회사 기본값 (확인 후 고칠 수 있음)', '보라색 = 기본값·자동을 사람이 고친 값 · 색 없음 = 자동 계산']);
  lg.font = { name: '맑은 고딕', size: 9, color: { argb: 'FF6B7380' } };
  lg.getCell(2).fill = yellow; lg.getCell(3).fill = blue; lg.getCell(4).fill = violet;
  add(['구분', '항목', '계산 기준', '산출 근거', '금액', '비율'], { bold: true, fill: sub });
  d.groups.forEach((g, gi) => {
    const gr = r.groups[gi];
    g.items.forEach((it, ii) => {
      if (!itemApplies(it, productOf(d))) return;
      const role = itemRole(it);
      const edited = itemEdited(it);
      const row = add([ii === 0 ? g.name : '', it.name, `${COST_BASIS.find((b) => b.id === it.basis)?.label ?? ''} · ${edited ? '직접 고침' : ROLE_LABEL[role]}`, gr.items[ii].formula + (it.note ? ` · ${it.note}` : ''), gr.items[ii].amount, r.cost ? `${((gr.items[ii].amount / r.cost) * 100).toFixed(1)}%` : ''], { num: [5] });
      const f = edited ? violet : role === 'need' || role === 'optional' ? yellow : role === 'default' ? blue : null;
      if (f && it.on !== false) { row.getCell(2).fill = f; row.getCell(5).fill = f; }
    });
    add(['', `${g.name} 소계`, '', '', gr.total, r.cost ? `${((gr.total / r.cost) * 100).toFixed(1)}%` : ''], { bold: true, fill: sub, num: [5] });
  });
  add(['지출 합계', '', '', '', r.cost, '100%'], { bold: true, fill: head, num: [5] });
  ws.addRow([]);

  add(['Ⅲ. 손익', '', '', '', '', ''], { bold: true, fill: head });
  add(['매출', '', '', '', r.revenue, ''], { num: [5] });
  add(['지출', '', '', '', r.cost, ''], { num: [5] });
  add(['사업이익 (시행)', '', '', judge(r.margin, s).label, r.profit, pct(r.margin)], { bold: true, fill: sub, num: [5] });
  add(['매출 대비 / 총사업비 대비', '', '', `${pct(r.margin)} / ${pct(r.costReturn)}`, null, ''], {});
  add(['대출 · 금리', `${d.finance?.rate ?? 8}% · ${d.months}개월`, '', '', r.loan, ''], { num: [5] });
  if (r.constructionProfit != null) add([`시공이익 (공사비 ${s.constructionMarginPct}%)`, '', '', '', r.constructionProfit, ''], { num: [5] });
  if (r.companyProfit != null) add(['회사 전체 이익 (시행 + 시공)', '', '', '', r.companyProfit, ''], { bold: true, fill: sub, num: [5] });
  const target = s.target ?? DEFAULT_TARGET;
  const ml = maxLandFor(d, target / 100);
  if (ml != null) add([`목표 ${target}% 최대 토지가`, r.landPy ? `평당 ${Math.round(ml / r.landPy / 10).toLocaleString()}만원` : '', '', `현재 ${won(r.land)}`, ml, ''], { num: [5] });
  ws.addRow([]);

  add(['Ⅳ. 사업 개요', '', '', '', '', ''], { bold: true, fill: head });
  const ov: [string, string][] = [
    ['소재지', d.address], ['용도지역', d.zoning],
    ['대지면적', `${d.landM2.toLocaleString()}㎡ (${toPy(d.landM2).toFixed(2)}평)`],
    ['건폐율 / 용적률', `${d.coverage}% / ${d.far}%`],
    ['연면적', `지상 ${d.aboveM2.toLocaleString()}㎡ + 지하 ${d.belowM2.toLocaleString()}㎡ = ${r.gfaM2.toLocaleString()}㎡ (${r.gfaPy.toFixed(2)}평)`],
    ['규모 / 주차', `${d.scale} / ${d.parking}대`], ['세대수 / 사업기간', `${r.units}세대 / ${d.months}개월`],
  ];
  ov.forEach(([k, v]) => { const row = add([k, v, '', '', '', '']); ws.mergeCells(row.number, 2, row.number, 6); });
  ws.addRow([]);

  if (d.site) {
    const sc0 = computeScale(d.site.scale);
    const si = d.site.scale;
    const py = (v: number) => `${v.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}㎡ (${toPy(v).toFixed(1)}평)`;
    add(['Ⅴ. 규모 검토', '', '', '', '', ''], { bold: true, fill: head });
    ([['대지면적', py(si.landM2)], ['제척부지 (도로·기부채납)', si.lossM2 ? py(si.lossM2) : '없음'], ['실사용 대지', py(sc0.netLandM2)], ['건폐율 / 용적률', `${sc0.appliedCov.toFixed(1)}% / ${sc0.appliedFar.toFixed(1)}%`],
      ['건축면적', py(sc0.buildingM2)], ['지상 / 지하 연면적', `${py(sc0.aboveM2)} / ${py(sc0.belowM2)}`], ['전체 연면적', py(sc0.totalM2)], ['규모', `지하 ${si.basements}층 / 지상 ${sc0.floorsAbove}층`], ['세대수 · 주차', `${sc0.units}세대 · ${sc0.parkingNeed}대`]] as [string, string][])
      .forEach(([k, v]) => { const row = add([k, v, '', '', '', '']); ws.mergeCells(row.number, 2, row.number, 6); });
  }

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
    w2.addRow(['규모 검토 · 확인 사항', '값', '', '', '출처', '근거']).font = { name: '맑은 고딕', size: 10, bold: true };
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
