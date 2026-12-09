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


def show(target, name, pattern, org=None, limit=25):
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
        print('  -', s[:600])
        n += 1
        if n >= limit:
            print('  …')
            break


if not OC:
    sys.exit('OC 없음')

show('law', '건축법', r'정북|일조')
show('law', '건축법 시행령', r'정북|일조 등의 확보|승용승강기|조경')
show('law', '건축법', r'승강기를 설치|6층 이상')
show('ordin', '서울특별시 도시계획 조례', r'제3종일반주거지역|제2종일반주거지역|2028|한시|소규모 건축물', org='서울특별시', limit=40)
show('ordin', '서울특별시 건축 조례', r'정북|일조|조경|15퍼센트|100분의 15', org='서울특별시', limit=30)
show('ordin', '서울특별시 주차장 설치 및 관리 조례', r'134|근린생활|다세대|오피스텔|세대당', org='서울특별시', limit=20)
show('law', '주차장법 시행령', r'근린생활|134|오피스텔|다세대', limit=15)
show('law', '주택건설기준 등에 관한 규정', r'주차장|세대당', limit=12)
show('law', '농지법 시행령', r'농지보전부담금의 ㎡당|100분의 30|5만원', limit=8)
show('law', '국토의 계획 및 이용에 관한 법률 시행령', r'^\d+\. 제3종일반주거지역|^\d+\. 준주거지역|건폐율의 최대한도|용적률의 최대한도', limit=12)
