"""공개 기사 본문을 받아 글자만 출력 (참고 자료 확인용)."""
import html, json, re, sys, urllib.request

URLS = sys.argv[1:]
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

def get(u):
    req = urllib.request.Request(u, headers={'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9'})
    with urllib.request.urlopen(req, timeout=30) as r:
        raw = r.read()
        cs = r.headers.get_content_charset() or ('euc-kr' if b'euc-kr' in raw[:2000].lower() else 'utf-8')
        return raw.decode(cs, 'replace')

def text_of(h):
    h = re.sub(r'(?is)<(script|style|noscript)[^>]*>.*?</\1>', ' ', h)
    h = re.sub(r'(?i)<br\s*/?>|</p>|</div>|</h\d>|</li>', '\n', h)
    t = html.unescape(re.sub(r'<[^>]+>', ' ', h))
    lines = [re.sub(r'[ \t ]+', ' ', l).strip() for l in t.split('\n')]
    return '\n'.join(l for l in lines if len(l) > 1)

for u in URLS:
    print('\n' + '=' * 20, u)
    try:
        h = get(u)
        m = re.search(r'Fusion\.globalContent\s*=\s*(\{.*?\});\s*Fusion\.', h, re.S)
        if m:
            g = json.loads(m.group(1))
            print('제목:', g.get('headlines', {}).get('basic'), '| 날짜:', g.get('display_date') or g.get('first_publish_date'))
            for el in g.get('content_elements', []):
                c = el.get('content') or ''
                if c: print(text_of(c))
            continue
        t = re.search(r'(?is)<title>(.*?)</title>', h)
        print('제목:', html.unescape(t.group(1)).strip() if t else '')
        body = None
        for pat in [r'(?is)<div[^>]+class="[^"]*se-main-container[^"]*"[^>]*>(.*)<div[^>]+class="[^"]*comment', r'(?is)<div[^>]+id="article_body"[^>]*>(.*?)</div>\s*<div', r'(?is)<article[^>]*>(.*?)</article>', r'(?is)<div[^>]+(?:id|class)="[^"]*(?:article|news_body|view_con|par)[^"]*"[^>]*>(.*?)</div>\s*</div>']:
            mm = re.search(pat, h)
            if mm and len(text_of(mm.group(1))) > 300: body = mm.group(1); break
        out = text_of(body or h)
        print(out[:9000])
    except Exception as e:
        print('ERROR', e)
