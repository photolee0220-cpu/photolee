/**
 * 뉴스: 평일 아침 서버가 항목(주제)별 키워드로 뉴스·법령·공고를 모은다 (AI 요약 없음, 제목·링크만)
 *  · 전 직원(현장 직원 포함)이 모든 항목을 본다. ★로 고른 항목은 [내 관심]에 모아 본다
 *  · 항목·키워드는 관리자가 바꾼다
 */
export type NewsKind = 'news' | 'law' | 'notice';
export const NEWS_KIND_LABEL: Record<NewsKind, string> = { news: '뉴스', law: '법령·입법예고', notice: '공고·보도자료' };
export interface NewsItem { id: string; kind: NewsKind; title: string; url: string; source: string; publishedAt: string; keyword: string; topic?: string | null }
/** from: 이번에 불러온 기간의 시작 (더 보기는 그 앞 2주) */
export interface NewsResult { items: NewsItem[]; updatedAt: string | null; source: 'public' | 'demo'; from?: string }
/** 한 번에 불러오는 기간 · 보관 기간 (서버가 60일 지난 기사를 지운다) */
export const NEWS_PAGE_DAYS = 14;
export const NEWS_KEEP_DAYS = 60;

export interface NewsTopic { key: string; label: string; keywords: string[] }

/** 기본 항목 (관리자가 바꾸기 전) — 서버 weekly-summary의 NEWS_TOPICS와 같다 */
export const DEFAULT_TOPICS: NewsTopic[] = [
  { key: 'gov', label: '정부 지원사업·공고', keywords: ['건설현장 AI 전환 지원', '스마트건설 지원사업', '중소건설사 지원사업'] },
  { key: 'law', label: '법령·제도 개정', keywords: ['건축법 개정', '주택법 개정', '건설산업기본법 개정'] },
  { key: 'safety', label: '안전·중대재해', keywords: ['건설현장 중대재해', '건설현장 사고', '산업안전보건 지침'] },
  { key: 'cost', label: '공사비·자재', keywords: ['철근 가격', '레미콘 가격', '건설공사비지수'] },
  { key: 'lh', label: 'LH·공공 발주', keywords: ['LH 신축매입약정', 'LH 매입임대', '공공주택 입찰 공고'] },
  { key: 'realty', label: '부동산·분양 시장', keywords: ['부동산 PF', '분양가', '오피스텔 분양', '도시형생활주택'] },
  { key: 'church', label: '교회 건축', keywords: ['교회 건축', '교회 신축', '교회 리모델링'] },
  { key: 'interior', label: '인테리어·디자인', keywords: ['인테리어 트렌드', '리모델링 시장', '상업공간 인테리어'] },
  { key: 'hr', label: '인사·노무·세무', keywords: ['근로기준법 개정', '최저임금', '건설업 세무'] },
  { key: 'industry', label: '건설업계·AI', keywords: ['건설사 AI', '스마트건설', '건설업계 동향'] },
];
/** 사업성 검토 화면에서 보는 항목 */
export const FEASIBILITY_TOPICS = ['realty', 'lh', 'law'];

/** 예전에 모은 소식(항목 없음)의 항목 */
export const topicOf = (n: Pick<NewsItem, 'topic' | 'kind' | 'title'>) => n.topic || (n.kind === 'law' ? 'law' : n.kind === 'notice' ? (/LH/.test(n.title) ? 'lh' : 'gov') : 'realty');

export interface NewsApi {
  /** 소식 2주치 (최근 것부터). before를 주면 그 앞 2주 */
  list(before?: string): Promise<NewsResult>;
  /** 항목·키워드 (관리자가 바꾼 것, 없으면 기본) */
  topics(): Promise<NewsTopic[]>;
  /** 항목·키워드 저장 (관리자만) */
  saveTopics(t: NewsTopic[]): Promise<void>;
}
