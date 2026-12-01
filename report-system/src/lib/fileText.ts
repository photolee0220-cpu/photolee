import { pdfText } from './pdfPages';

/** 올리는 파일에서 글자를 읽는다 (자료실 검색·AI용). 못 읽는 형식은 빈 문자열.
 *  PDF는 글자 층을 읽고, 엑셀(.xlsx)·한글(.hwpx)·워드(.docx)는 압축을 풀어 본문 XML의 글자만 모은다.
 *  옛 한글(.hwp)·옛 엑셀(.xls)은 형식이 달라 읽지 않는다 (파일 이름으로만 찾는다). */
export async function fileText(f: File, max = 200_000): Promise<string> {
  const name = f.name.toLowerCase();
  try {
    if (f.type === 'application/pdf' || name.endsWith('.pdf')) {
      const url = URL.createObjectURL(f);
      try { return (await pdfText(url)).slice(0, max); } finally { URL.revokeObjectURL(url); }
    }
    if (!/\.(xlsx|hwpx|docx)$/.test(name)) return '';
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await f.arrayBuffer());
    const xml = (path: string) => zip.file(path)?.async('string') ?? Promise.resolve('');
    const texts = (s: string, tag: string) => [...s.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, 'g'))].map((m) => unescape(m[1]));

    if (name.endsWith('.docx')) {
      const doc = await xml('word/document.xml');
      return doc.split(/<\/w:p>/).map((p) => texts(p, 'w:t').join('')).filter(Boolean).join('\n').slice(0, max);
    }
    if (name.endsWith('.hwpx')) {
      const sections = Object.keys(zip.files).filter((p) => /^Contents\/section\d+\.xml$/i.test(p)).sort();
      const out: string[] = [];
      for (const p of sections) out.push((await xml(p)).split(/<\/hp:p>/).map((para) => texts(para, 'hp:t').join('')).filter(Boolean).join('\n'));
      return out.join('\n').slice(0, max);
    }
    // 엑셀: 공유 문자열 + 시트마다 한 행씩 " | "로
    const shared = texts((await xml('xl/sharedStrings.xml')).replace(/<rPh[\s\S]*?<\/rPh>/g, ''), 't');
    const sheets = Object.keys(zip.files).filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p)).sort((a, b) => Number(/\d+/.exec(a.split('/').pop()!)?.[0]) - Number(/\d+/.exec(b.split('/').pop()!)?.[0]));
    const out: string[] = [];
    for (const p of sheets) {
      const s = await xml(p);
      for (const row of s.split(/<\/row>/)) {
        const cells = [...row.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map(([, attrs, body]) => {
          const v = /<v>([^<]*)<\/v>/.exec(body)?.[1] ?? texts(body, 't').join('');
          return /t="s"/.test(attrs) ? shared[Number(v)] ?? '' : unescape(v);
        }).filter((c) => c !== '');
        if (cells.length) out.push(cells.join(' | '));
        if (out.join('\n').length > max) break;
      }
    }
    return out.join('\n').slice(0, max);
  } catch {
    return '';
  }
}

const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
