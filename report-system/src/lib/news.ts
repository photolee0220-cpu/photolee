/** 사업성 검토: 뉴스·법령·공고 (서버가 평일 아침 모은다) */
export type NewsKind = 'news' | 'law' | 'notice';
export const NEWS_KIND_LABEL: Record<NewsKind, string> = { news: '뉴스', law: '법령·입법예고', notice: '공고·보도자료' };
export interface NewsItem { id: string; kind: NewsKind; title: string; url: string; source: string; publishedAt: string; keyword: string }
export interface NewsResult { items: NewsItem[]; updatedAt: string | null; source: 'public' | 'demo' }
