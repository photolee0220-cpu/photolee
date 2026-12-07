import { api } from './client';
import { triggerDownload } from './fileTypes';
import { docLabel } from './talkTypes';
import type { Snapshot } from './types';

/**
 * 현장 자료 내려받기 (관리자만): 한 현장·기간의 사진·파일을 폴더별로 묶고, 목록.xlsx에 날짜·작성자·그날 보고 내용을 함께 남긴다.
 * 사진만 있으면 나중에 무슨 사진인지 모르므로, 보고 내용이 사진과 같이 있어야 분쟁·인수인계 자료가 된다.
 */

export type ExportKind = 'daily' | 'weekly' | 'files' | 'chat';
export const EXPORT_KINDS: { id: ExportKind; label: string; folder: string }[] = [
  { id: 'daily', label: '일일보고 사진', folder: '일일보고' },
  { id: 'weekly', label: '주간보고 사진', folder: '주간보고' },
  { id: 'files', label: '주간보고 첨부파일', folder: '첨부파일' },
  { id: 'chat', label: '현장 채팅방 사진·파일', folder: '현장채팅' },
];

export interface ExportRow {
  kind: ExportKind;
  /** 기준 날짜 (일일보고 날짜, 주간보고 주차, 채팅·자료 날짜) */
  date: string;
  author: string;
  dept: string;
  /** 원래 파일 이름 (확장자를 살린다) */
  original: string;
  url: string;
  uploadedAt: string;
  /** 그날 보고 내용·사진 설명·채팅 메시지·자료 설명 */
  content: string;
  /** 자료 종류 (회의록 등) */
  category?: string;
  sizeBytes: number;
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || '이름없음';
const extOf = (name: string, fallback: string) => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? fallback).toLowerCase();
const kst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
const kstTime = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
/** 보고 글의 강조 표시([b]…[/b] 등)를 뺀다 */
const plain = (t: string) => t.replace(/\[\/?(b|red|blue|hl)\]/g, '').trim();

/** 고른 종류의 자료를 모은다 */
export async function collectSiteExport(siteId: string, from: string | null, to: string | null, kinds: ExportKind[], snap: Snapshot): Promise<ExportRow[]> {
  const name = (id: string | null | undefined) => snap.members.find((m) => m.id === id)?.name ?? '';
  const dept = (id: string | null | undefined) => snap.departments.find((d) => d.id === id)?.name ?? '';
  const rows: ExportRow[] = [];
  if (kinds.some((k) => k !== 'chat')) {
    const d = await api.admin.siteExport(siteId, from, to);
    if (kinds.includes('daily')) rows.push(...d.daily.map((x): ExportRow => ({ kind: 'daily', date: x.date, author: name(x.authorId), dept: dept(x.departmentId), original: 'photo.jpg', url: x.url, uploadedAt: x.createdAt, content: plain(x.content), sizeBytes: 0 })));
    if (kinds.includes('weekly')) rows.push(...d.weekly.map((x): ExportRow => ({ kind: 'weekly', date: x.weekId, author: name(x.uploadedBy), dept: dept(x.departmentId), original: 'photo.jpg', url: x.url, uploadedAt: x.createdAt, content: [x.caption, plain(x.content)].filter(Boolean).join('\n— 그 주 현장 보고 —\n'), sizeBytes: 0 })));
    if (kinds.includes('files')) rows.push(...d.files.map((x): ExportRow => ({ kind: 'files', date: x.weekId, author: name(x.authorId ?? x.uploadedBy), dept: dept(x.departmentId), original: x.fileName, url: x.url, uploadedAt: x.createdAt, content: plain(x.content), sizeBytes: x.sizeBytes })));
  }
  if (kinds.includes('chat')) {
    const c = await api.talk.docs.exportSite(siteId, from, to);
    // 자료실에 들어간 파일은 자료 정보(종류·제목)로 한 번만 넣는다
    const inDocs = new Set(c.docs.filter((x) => x.messageId).map((x) => `${x.messageId}|${x.fileName}`));
    rows.push(...c.docs.filter((x) => x.url).map((x): ExportRow => ({ kind: 'chat', date: x.docDate, author: name(x.uploadedBy), dept: '', original: x.fileName, url: x.url, uploadedAt: x.createdAt, content: [x.title !== x.fileName.replace(/\.[^.]*$/, '') ? x.title : '', x.note].filter(Boolean).join(' · '), category: docLabel(x.category, x.subcategory), sizeBytes: x.size })));
    for (const m of c.messages) {
      for (const a of m.attachments) {
        if (!a.url || inDocs.has(`${m.id}|${a.name}`)) continue;
        rows.push({ kind: 'chat', date: kst(m.createdAt), author: name(m.authorId), dept: '', original: a.name, url: a.url, uploadedAt: m.createdAt, content: m.text, sizeBytes: a.size });
      }
    }
  }
  const order: ExportKind[] = ['daily', 'weekly', 'files', 'chat'];
  return rows.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.date.localeCompare(b.date) || a.uploadedAt.localeCompare(b.uploadedAt));
}

/** ZIP 안 경로: 종류 폴더 / 날짜_작성자(또는 부서)_번호.확장자 */
function pathsFor(rows: ExportRow[]): string[] {
  const used = new Set<string>();
  const no = new Map<string, number>();
  return rows.map((r) => {
    const folder = EXPORT_KINDS.find((k) => k.id === r.kind)!.folder;
    const ext = extOf(r.original, 'jpg');
    let base: string;
    if (r.kind === 'daily') base = `${r.date}_${r.author || '작성자'}`;
    else if (r.kind === 'weekly') base = `${r.date}주_${r.dept || '부서'}`;
    else if (r.kind === 'files') base = `${r.date}주_${r.dept || '부서'}_${r.original.replace(/\.[^.]*$/, '')}`;
    else base = `${r.date}_${r.category ? `${r.category.replace(' › ', '-')}_` : ''}${r.original.replace(/\.[^.]*$/, '')}`;
    base = safe(base);
    let name: string;
    if (r.kind === 'daily' || r.kind === 'weekly') {
      const n = (no.get(base) ?? 0) + 1;
      no.set(base, n);
      name = `${base}_${n}.${ext}`;
    } else name = `${base}.${ext}`;
    let path = `${folder}/${name}`;
    for (let i = 2; used.has(path); i++) path = `${folder}/${name.replace(/\.([^.]*)$/, ` (${i}).$1`)}`;
    used.add(path);
    return path;
  });
}

/** 목록.xlsx: 파일마다 한 줄 (파일 이름을 누르면 같은 ZIP 안의 파일이 열린다) */
async function buildList(rows: ExportRow[], paths: string[], ok: boolean[], meta: { site: string; period: string; by: string }): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const info = wb.addWorksheet('안내');
  info.columns = [{ width: 18 }, { width: 70 }];
  const counts = EXPORT_KINDS.map((k) => `${k.label} ${rows.filter((r, i) => r.kind === k.id && ok[i]).length}개`).join(' · ');
  [
    ['현장', meta.site],
    ['기간', meta.period],
    ['내려받은 사람', meta.by],
    ['만든 시각', kstTime(new Date().toISOString())],
    ['담긴 파일', counts],
    ['참고', '올린 시각은 시스템이 기록한 시각입니다. 사진은 올릴 때 크기를 줄여 저장해서 사진 속 촬영 시각·위치 정보는 없습니다.'],
    ['참고', '목록 시트의 파일 이름을 누르면 같은 폴더(압축을 푼 곳) 안의 파일이 열립니다.'],
  ].forEach((r) => info.addRow(r));
  info.getColumn(1).font = { bold: true };
  info.getColumn(2).alignment = { wrapText: true, vertical: 'top' };

  const ws = wb.addWorksheet('목록', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: '번호', width: 6 }, { header: '종류', width: 16 }, { header: '날짜', width: 12 }, { header: '작성자', width: 10 },
    { header: '부서·자료종류', width: 14 }, { header: '파일', width: 38 }, { header: '올린 시각', width: 17 }, { header: '내용 (그날 보고·설명·메시지)', width: 80 },
  ];
  ws.getRow(1).font = { bold: true };
  rows.forEach((r, i) => {
    const row = ws.addRow([
      i + 1, EXPORT_KINDS.find((k) => k.id === r.kind)!.label, r.date, r.author, r.category ?? r.dept,
      ok[i] ? { text: paths[i], hyperlink: paths[i] } : `${paths[i]} (받지 못함)`, kstTime(r.uploadedAt), r.content.slice(0, 5000),
    ]);
    row.alignment = { vertical: 'top', wrapText: true };
    if (ok[i]) row.getCell(6).font = { color: { argb: 'FF1F5FBF' }, underline: true };
  });
  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

/** ZIP을 만들어 내려받는다 (4개씩 나눠 받는다, 사진·PDF는 이미 압축돼 있어 다시 압축하지 않는다) */
export async function downloadSiteZip(rows: ExportRow[], meta: { site: string; period: string; by: string; fileName: string }, onProgress: (done: number, total: number) => void): Promise<{ count: number; failed: number; bytes: number }> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  const paths = pathsFor(rows);
  const ok = rows.map(() => false);
  let done = 0;
  let next = 0;
  let bytes = 0;
  const worker = async () => {
    while (next < rows.length) {
      const i = next++;
      try {
        const res = await fetch(rows[i].url);
        if (!res.ok) throw new Error(String(res.status));
        const buf = await res.arrayBuffer();
        bytes += buf.byteLength;
        zip.file(paths[i], buf, { binary: true });
        ok[i] = true;
      } catch { /* 목록에 '받지 못함'으로 남긴다 */ }
      onProgress(++done, rows.length);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  zip.file('목록.xlsx', await buildList(rows, paths, ok, meta));
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, `${safe(meta.fileName)}.zip`);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  const count = ok.filter(Boolean).length;
  return { count, failed: rows.length - count, bytes };
}
