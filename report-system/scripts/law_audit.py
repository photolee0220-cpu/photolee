"""법제처 국가법령정보 OPEN API로 법령·조례 본문을 받아, 키워드가 든 문장만 출력한다 (점검용).
사용: OC=... python3 -I law_audit.py  (인증키는 환경변수로만)
"""
import json, os, re, sys, urllib.parse, urllib.request

OC = os.environ.get('OC', '')
BASE = 'https://www.law.go.kr/DRF'


def get(path, **q):
    q.update(OC=OC, type='JSON')
    url = f'{BASE}/{path}?{urllib.parse.urlencode(q)}'
    with urllib.request.urlopen(url, timeout=40) as r:
        return json.loads(r.read().decode('utf-8'))


def find(target, name, org=None):
    res = get('lawSearch.do', target=target, query=name, display=100)
    box = res.get('LawSearch') or res.get('OrdinSearch') or {}
    rows = box.get('law') or box.get('ordin') or []
    if isinstance(rows, dict):
        rows = [rows]
    for r in rows:
        nm = r.get('법령명한글') or r.get('자치법규명')
        if nm == name and (org is None or r.get('지자체기관명') == org):
            return r
    return None


def strings(o):
    if isinstance(o, str):
        yield o
    elif isinstance(o, dict):
        for v in o.values():
            yield from strings(v)
    elif isinstance(o, list):
        for v in o:
            yield from strings(v)


def show(target, name, pattern, org=None, limit=25, width=600):
    print(f'\n######## {name}')
    r = find(target, name, org)
    if not r:
        print('  (못 찾음)')
        return
    mst = r.get('법령일련번호') or r.get('자치법규일련번호')
    print(f"  시행 {r.get('시행일자')} · 공포 {r.get('공포일자')} · 번호 {r.get('공포번호')} · {r.get('제개정구분명')}")
    body = get('lawService.do', target=target, MST=mst)
    seen, n = set(), 0
    for s in strings(body):
        s = re.sub(r'\s+', ' ', s).strip()
        if len(s) < 8 or s in seen or not re.search(pattern, s):
            continue
        seen.add(s)
        print('  -', s[:width])
        n += 1
        if n >= limit:
            print('  …')
            break


if not OC:
    sys.exit('OC 없음')

# 감시 목록 중 이름이 안 맞는 조례 찾기: 시·군별 조례 이름 후보를 출력
for org, q in [('경기도 양평군', '양평군 도시계획'), ('경기도 가평군', '가평군 군계획'), ('경기도 연천군', '연천군 군계획'), ('경기도 양평군', '양평군 건축'), ('경기도 가평군', '가평군 건축'), ('경기도 연천군', '연천군 건축'), ('경기도 화성시', '화성시 도시계획'), ('경기도 화성시', '화성시 건축')]:
    res = get('lawSearch.do', target='ordin', query=q, display=50)
    box = res.get('OrdinSearch') or {}
    rows = box.get('law') or []
    if isinstance(rows, dict): rows = [rows]
    print(org, q, '→', [r.get('자치법규명') + '/' + r.get('지자체기관명', '') for r in rows if (r.get('지자체기관명') or '').startswith(org[:4])][:6])
sys.exit(0)
