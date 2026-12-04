/** 메모장·유튜브·메뉴 링크: 체험판·실제 서버 모두 켬 (끄려면 false) */
export const previewOn = () => true;

/** 업무 분석: 체험판·실제 서버 모두 (admin 계정만) */
export const workmapOn = () => true;

/** 이슈 기록장·사람별 기록: admin 계정만 (시험 운영 중, 공유한 것만 대표님 대시보드에) */
export const issuesOn = () => true;

/** 직원 복지 (레이어스 창가석 예약): 모든 직원 */
export const welfareOn = () => true;

/** 관리자 AI 비서: admin 계정만 */
export const assistantOn = () => true;

/** 사업성 검토 (시행): 대표님·관리자·지정한 사람 */
export const feasibilityOn = () => true;

/** 이 기기에서 앱을 열면 채팅부터 */
const START_KEY = 'sadakdari-start-chat';
export const startWithChat = () => { try { return localStorage.getItem(START_KEY) === '1'; } catch { return false; } };
export const setStartWithChat = (on: boolean) => { try { if (on) localStorage.setItem(START_KEY, '1'); else localStorage.removeItem(START_KEY); } catch { /* 저장 못 해도 괜찮다 */ } };

/** 대표님 보고 신청: 대표님 의견으로 화면에서 숨김 (서버 기능은 그대로, 다시 켜려면 true) */
export const briefingsOn = () => false;
