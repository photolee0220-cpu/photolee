import { api } from './client';

/** 메모장·유튜브·메뉴 링크: 체험판·실제 서버 모두 켬 (끄려면 false) */
export const previewOn = () => true;

/** 업무 분석: 체험판·실제 서버 모두 (admin 계정만) */
export const workmapOn = () => true;

/** 이 기기에서 앱을 열면 채팅부터 */
const START_KEY = 'sadakdari-start-chat';
export const startWithChat = () => { try { return localStorage.getItem(START_KEY) === '1'; } catch { return false; } };
export const setStartWithChat = (on: boolean) => { try { if (on) localStorage.setItem(START_KEY, '1'); else localStorage.removeItem(START_KEY); } catch { /* 저장 못 해도 괜찮다 */ } };

/** 대표님 보고 신청: 체험판에서 먼저 보여 준다 */
export const briefingsOn = () => api.mode === 'demo';
