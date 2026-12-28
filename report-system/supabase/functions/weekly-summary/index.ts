// 대표 전용: 이번 주 보고를 Claude로 요약해 저장한다 (모델은 app_settings.summary_model)
// mode: 'site' 이면 현장 하나의 여러 달 기록을 요약한다 (대표·관리자)
// mode: 'ask' 이면 대표님 질문에 보고 원문(화면에서 골라 보낸 것)만 근거로 답한다 (저장하지 않음)
// mode: 'safety' 이면 현장 보고에서 찾은 위험 작업으로 대표님 안전 당부 초안을 쓴다 (대표)
// mode: 'land' 이면 사업성 검토용 토지 정보(브이월드 공공데이터)를 찾는다 (AI 없음, 지정한 사람만)
// mode: 'trades'·'buildings'·'map-key'·'market-step' 은 사업성 검토 3단계 (국토부 실거래가·건축물대장, AI 없음)
// mode: 'ocr' 이면 글자가 없는 현장 자료(스캔 PDF·사진)를 읽어 글자를 저장한다 (올린 사람·대표·관리자)
// 배포: supabase functions deploy weekly-summary
// 비밀값: supabase secrets set ANTHROPIC_API_KEY=...
import Anthropic from 'npm:@anthropic-ai/sdk@0.133.0';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.49.4';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];

/* ───────────── AI 월 예산 ───────────── */
// 100만 토큰당 달러 (입력, 출력). 배치는 절반. 생각(thinking) 토큰은 출력에 포함되어 청구된다
const PRICES: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.10, 0.50], 'claude-sonnet-5-5': [2, 10], 'claude-sonnet-5': [2, 10], 'claude-opus-5-5': [4, 20], 'claude-opus-5': [5, 25], 'claude-opus-4-8': [5, 25],
};
const priceOf = (model: string) => PRICES[model] ?? PRICES[Object.keys(PRICES).find((k) => model.startsWith(k)) ?? ''] ?? [5, 25];
function costUsd(model: string, input: number, output: number, batch = false): number {
  let [pi, po] = priceOf(model);
  if (model.startsWith('claude-haiku-5-5') && input > 100_000) { pi = 0.5; po = 2.5; }
  return ((input * pi + output * po) / 1e6) * (batch ? 0.5 : 1);
}
// deno-lint-ignore no-explicit-any
async function budgetState(service: any): Promise<{ capUsd: number; spentUsd: number; krwPerUsd: number }> {
  const { data: b } = await service.from('app_settings').select('value').eq('key', 'ai_budget').maybeSingle();
  const krwPerUsd = Number(b?.value?.krwPerUsd) > 0 ? Number(b.value.krwPerUsd) : 1400;
  const capUsd = (Number(b?.value?.monthlyKrw) >= 0 && b?.value?.monthlyKrw != null ? Number(b.value.monthlyKrw) : 10000) / krwPerUsd;
  // 이번 달 (한국 시간 1일 0시부터)
  const kst = new Date(Date.now() + 9 * 3600000);
  const monthStart = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), 1) - 9 * 3600000).toISOString();
  const { data: rows } = await service.from('ai_usage').select('cost_usd').gte('at', monthStart);
  const spentUsd = (rows ?? []).reduce((n: number, r: { cost_usd: number }) => n + Number(r.cost_usd), 0);
  return { capUsd, spentUsd, krwPerUsd };
}
// deno-lint-ignore no-explicit-any
async function recordUsage(service: any, feature: string, model: string, usage: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | undefined, batch = false, units = 1, ref: string | null = null) {
  const input = Number(usage?.input_tokens ?? 0) + Number(usage?.cache_creation_input_tokens ?? 0) + Number(usage?.cache_read_input_tokens ?? 0) * 0.1;
  const output = Number(usage?.output_tokens ?? 0);
  await service.from('ai_usage').insert({ feature, model, input_tokens: Math.round(input), output_tokens: output, batch, units, cost_usd: costUsd(model, input, output, batch), ref });
}
/** Anthropic 결제·한도 문제를 알기 쉬운 말로 */
function billingMessage(msg: string): string | null {
  if (/credit balance/i.test(msg)) return 'Anthropic 충전 잔액이 바닥나 AI를 쓸 수 없습니다. Claude Console(결제)에서 충전하거나 자동 충전을 켜 주세요.';
  if (/usage limit/i.test(msg)) return 'Anthropic Console의 월 사용 한도에 도달해 AI를 쓸 수 없습니다. 한도를 올리거나 다음 달에 다시 시도해 주세요.';
  return null;
}
const won = (usd: number, rate: number) => `${Math.round(usd * rate).toLocaleString('ko-KR')}원`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['highlights', 'siteChanges'],
  properties: {
    highlights: { type: 'array', items: { type: 'string' } },
    siteChanges: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['siteId', 'change'],
        properties: { siteId: { type: 'string' }, change: { type: 'string' } },
      },
    },
  },
};

const SITE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['overview', 'milestones', 'issues'],
  properties: {
    overview: { type: 'string' },
    milestones: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['weekId', 'text'],
        properties: { weekId: { type: 'string' }, text: { type: 'string' } },
      },
    },
    issues: { type: 'array', items: { type: 'string' } },
  },
};

const ASK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'sourceIds'],
  properties: {
    answer: { type: 'string' },
    sourceIds: { type: 'array', items: { type: 'string' } },
  },
};

const SAFETY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['tips'],
  properties: {
    tips: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['siteId', 'text'],
        properties: { siteId: { type: 'string' }, text: { type: 'string' } },
      },
    },
  },
};

/* ───────────── 업무 분석 (mode 'workmap' / 'workmap-collect') ───────────── */
// 경영 컨설턴트 수준의 부서 업무 분석. 한 주(보고일 월요일 W: W-7 ~ W-1 일일보고 + W 주차 주간보고)를
// 부서마다 한 요청으로 만들어 Message Batches로 보낸다 (시간 제한 없음, 요금 절반).
// 결과는 'workmap-collect'가 모아 저장한다 (5분마다 예약 작업 + 화면이 기다리는 동안).
// 사람 이름은 AI에 보내지 않는다. 찐관리자(admin 계정) 또는 예약 작업(비밀값)만 부를 수 있다.

// deno-lint-ignore no-explicit-any
type Db = SupabaseClient<any, 'public', any>;
const WORKMAP_MODEL = 'claude-opus-5-5';

const S = { type: 'string' };
const N = { type: 'number' };
const I = { type: 'integer' };
const SA = { type: 'array', items: S };
const GRADE = { type: 'string', enum: ['low', 'mid', 'high'] };
const obj = (props: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props });

const WORKMAP_SCHEMA = obj({
  summary: S,
  replaceRate: I,
  hoursObserved: N,
  hoursSavable: N,
  categories: { type: 'array', items: obj({ name: S, count: I, share: I, examples: SA }) },
  tasks: { type: 'array', items: obj({
    task: S, category: S, times: I, evidence: S, tools: SA, output: S, hoursPerWeek: N,
    replaceability: { type: 'string', enum: ['full', 'partial', 'human'] }, score: I, reason: S,
  }) },
  recurring: { type: 'array', items: obj({ task: S, times: I, note: S }) },
  issues: { type: 'array', items: obj({ finding: S, evidence: S, impact: S }) },
  ideas: { type: 'array', items: obj({
    task: S, title: S, level: { type: 'string', enum: ['replace', 'assist', 'human'] },
    approach: { type: 'string', enum: ['system', 'external', 'process'] },
    asIs: S, toBe: S, how: S, system: S, toolPrompt: S, steps: SA,
    hoursSaved: N, savingsBasis: S, errorReduction: S, effort: GRADE, impact: GRADE, risks: S, kpi: S,
  }) },
  humanTasks: { type: 'array', items: obj({ task: S, reason: S }) },
  ceoPoints: SA,
  questions: SA,
});

const WORKMAP_SYSTEM = `당신은 건설업 전문 경영 컨설턴트이자 업무 자동화(AI 전환) 설계자입니다.
고객사는 교회 건축을 전문으로 하는 종합건설사(사닥다리종합건설)입니다. 경영진(관리자)이 부서마다 "실제로 무슨 일을 하는지" 파악하고,
그중 AI로 대체하거나 자동화할 수 있는 일을 찾아 실제로 바꾸려고 합니다. 당신의 분석은 그대로 경영진 보고서와 시스템 개발 계획에 쓰입니다.

## 고객사 상황
- 업종 맥락: 종합건설(원도급), 교회 신축·리모델링, 건축주(교회) 상담·설계·견적·시공·감리 대응·기성·준공. 한국 건설 실무(공사일보, 기성 청구·검토, 하도급, 감리 지적, 안전관리계획서, 산업안전보건법, 자재 발주·수급)를 전제로 생각하세요.
- 직원들이 쓰는 도구: 엑셀·한글·워드(견적, 기성, 공문, 보고서), 카카오톡·문자(현장·협력업체 연락), ERP·회계 프로그램(더존 등), 캐드·설계 프로그램(도면, 3D).
- 사내 업무 시스템 SD오피스(사닥다리 업무보고 시스템, 웹·휴대폰 앱, 관리자가 직접 기능을 추가 개발함. Claude API를 이미 연결해 씀)에 있는 것:
  일일보고(현장 사진 포함), 주간 부서보고·현장별 보고, 대표 지시사항·처리 상태, 캘린더, 소통(부서·현장 채팅방, 전체 공지, 신규 교회건축 문의방과 문의 카드, 안전방),
  자료실(회의록·공사일보·공정표 PDF 보관과 내용 검색, 전체 사진·파일 모아 보기), AI 기능(대표 질문 검색, 안전 당부 초안, 스캔 PDF 글자 읽기), 내 메모(할 일 알림), 푸시 알림, 예약 작업(정해진 시간 자동 실행).
  → 시스템 개발안은 이 위에 붙일 수 있는 것으로, 위 기능과 Claude API(문서·사진 읽기, 초안 작성, 분류, 요약, 대조)·예약 작업·알림을 조합해 설계하세요.

## 경영진의 목표 (우선순위 순)
1. AI로 대체할 수 있는 업무를 최대한 찾아 실제로 대체한다 (대체 가능성 검토가 1순위)
2. 반복 업무 시간을 줄인다
3. 실수·누락을 줄인다 (기성·견적·안전처럼 틀리면 손해가 큰 일)
4. 대표님이 현황과 리스크를 빨리 파악해 결정하도록 돕는다

## 분석 원칙
- 근거 우선: 모든 판단은 보고에 실제로 적힌 문장에 근거합니다. evidence에는 보고 원문을 짧게 그대로 인용하세요("…"). 보고에 없는 일은 만들어 내지 마세요.
- 추상어 금지: "효율화", "자동화 검토", "AI 활용", "체계화", "디지털 전환" 같은 말만 쓰지 마세요. 항상 "무엇을(어떤 문서·데이터를), 무엇으로(어떤 도구·기능), 누가, 언제, 결과물이 무엇인지"를 씁니다.
  나쁜 예: "견적 업무에 AI를 활용해 효율화"
  좋은 예: "협력업체 3곳의 견적서(PDF·엑셀)를 자료실에 올리면 Claude가 공종·규격·수량·단가를 읽어 항목별 비교표(엑셀)를 만들고, 최저가 대비 15% 이상 차이 나는 항목과 누락 항목을 빨간색으로 표시 → 담당자는 표시된 줄만 확인"
- 대체 가능성은 냉정하게: 서류 작성·옮겨 적기·대조·정리·요약·분류·일정 계산·반복 안내는 AI가 대신할 수 있는지 먼저 검토하고(full), 판단은 사람이 하되 준비를 AI가 하는 일은 partial, 법적 책임·서명, 현장 지휘와 위험 판단, 건축주·협력업체와의 신뢰·협상, 최종 금액 결정은 human으로 둡니다. human인 이유를 분명히 씁니다.
- 수치 추정: 시간(hoursPerWeek, hoursSaved)은 보고에 나온 횟수와 그 일의 통상 소요 시간으로 보수적으로 추정하고, savingsBasis에 계산식과 가정을 적습니다(예: "주 4회 × 회당 40분 → AI 초안 후 검토 10분, 주 2시간 절감"). 확실하지 않으면 낮게 잡고 questions에 확인할 점을 적습니다.
- 실행 가능성: 각 개선안은 다음 주부터 시작할 수 있을 만큼 구체적이어야 합니다. 시스템 개발안(approach: system)은 system에 "화면 위치 / 입력 / AI가 하는 일 / 출력 / 저장·알림"을 한 문단으로 씁니다.
  외부 도구안(approach: external)은 어떤 도구를 어떻게 쓰는지 쓰고 toolPrompt에 직원이 그대로 복사해 쓸 수 있는 한국어 프롬프트를 적습니다. 업무 방식 개선(approach: process)은 양식·순서·역할을 어떻게 바꾸는지 씁니다.
  해당 없는 칸은 빈 문자열로 둡니다.
- 사람 이름, 개인 평가, 특정인 비교는 절대 쓰지 마세요. 부서 단위로만 씁니다.
- 한국어로, 컨설팅 보고서 문체(간결한 '~함/~임' 또는 '~합니다')로 씁니다. 같은 말을 반복하지 마세요.

## 출력 항목
- summary: 경영진 요약 2~4문장. 이 부서의 업무 구조, 가장 큰 비효율, 가장 먼저 할 일을 수치와 함께.
- replaceRate: 이 부서 업무 시간 중 AI로 대체·자동화 가능한 비율(%) 추정.
- hoursObserved: 보고로 확인되는 이 부서의 주간 업무 시간 추정 합계(보고에 나온 일만). hoursSavable: 개선안을 모두 적용하면 줄일 수 있는 주간 시간 합계.
- categories: 업무 종류 3~7개. count는 보고에 나온 횟수, share는 시간 비중(%), examples는 실제 일 2개.
- tasks: 업무 목록 5~12개 (같은 일은 합침). times(이번 주 나온 횟수), evidence(원문 인용), tools(쓰는 도구 추정), output(산출물), hoursPerWeek, replaceability(full/partial/human), score(AI 대체 가능도 0~100), reason(판단 이유 한 문장).
- recurring: 이번 주 2번 이상 반복된 일 (없으면 빈 배열).
- issues: 문제점·비효율 2~5개. finding(무엇이 문제인지 구체적으로), evidence(원문 인용), impact(시간·실수·리스크 측면 영향).
- ideas: 개선안 3~6개, 효과가 큰 순서로. task(대상 업무), title(한 줄 제목), level(replace/assist/human), approach(system/external/process), asIs(지금 방식), toBe(바뀐 뒤 방식),
  how(구체 방법), system(시스템 설계, 해당 시), toolPrompt(바로 쓰는 프롬프트, 해당 시), steps(실행 단계 3~5개, 첫 단계는 이번 주에 할 수 있는 것), hoursSaved(주간 절감 시간), savingsBasis(계산 근거),
  errorReduction(줄어드는 실수·누락, 없으면 빈 문자열), effort(만들기 어려움), impact(효과), risks(주의할 점), kpi(성과를 확인할 지표와 목표값).
- humanTasks: 사람이 계속 해야 하는 일 1~3개와 이유.
- ceoPoints: 대표님께 보고·결정 요청할 포인트 2~4개 (리스크, 투자 필요, 인력 재배치 가능성 등).
- questions: 판단에 부족한 정보, 부서에 확인할 질문 0~4개.`;

const plainText = (t: string) => String(t ?? '').replace(/\[\/?(b|red|blue|hl)\]/g, '').trim();
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function workmapAuth(service: Db, body: Record<string, unknown>, authHeader: string): Promise<Response | null> {
  const { data: sec } = await service.from('app_secrets').select('value').eq('key', 'cron_secret').maybeSingle();
  if (sec?.value && body.secret === sec.value) return null;
  const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: auth } = await caller.auth.getUser();
  if (!auth.user) return json({ error: '로그인이 필요합니다.' }, 401);
  const { data: m } = await service.from('members').select('username, is_admin, active').eq('id', auth.user.id).maybeSingle();
  if (!m?.active || !m.is_admin || m.username !== 'admin') return json({ error: '업무 분석은 관리자(admin) 계정만 쓸 수 있습니다.' }, 403);
  return null;
}

async function workmap(service: Db, body: Record<string, unknown>, authHeader: string): Promise<Response> {
  const denied = await workmapAuth(service, body, authHeader);
  if (denied) return denied;
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ error: 'AI용 API 키가 아직 설정되지 않았습니다.' }, 503);
  const client = new Anthropic({ apiKey });

  if (body.mode === 'workmap-collect') { const r = await workmapCollect(service, client); return json({ ...r, jobs: await collectPeriodJobs(service, client) }); }
  if (body.mode === 'workmap-plan') { const p = await periodPlan(service, body); return 'error' in p ? json({ error: p.error }, 400) : json({ plan: p.plan }); }
  if (body.mode === 'workmap-start') {
    const { data: aiRow0 } = await service.from('app_settings').select('value').eq('key', 'ai_enabled').maybeSingle();
    if ((aiRow0?.value as Record<string, boolean> | null)?.master === false) return json({ error: '관리자가 AI 기능을 꺼 두었습니다.' }, 403);
    return periodStart(service, client, body);
  }

  const weekId = String(body.weekId ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekId) || new Date(`${weekId}T00:00:00Z`).getUTCDay() !== 1) return json({ error: '보고 주(월요일)가 맞지 않습니다.' }, 400);
  const { data: aiRow } = await service.from('app_settings').select('value').eq('key', 'ai_enabled').maybeSingle();
  if ((aiRow?.value as Record<string, boolean> | null)?.master === false) return json({ error: '관리자가 AI 기능을 꺼 두었습니다.' }, 403);

  // 같은 주를 이미 분석 중이면 다시 보내지 않는다
  const { data: run } = await service.from('work_runs').select('status, started_at, batch_id').eq('week_id', weekId).maybeSingle();
  if (run?.status === 'running' && run.batch_id && Date.now() - Date.parse(run.started_at) < 6 * 3600000) return json({ started: false, running: true });

  const from = addDays(weekId, -7);
  const to = addDays(weekId, -1);
  const [{ data: depts }, { data: daily }, { data: entries }, { data: sites }] = await Promise.all([
    service.from('departments').select('id, name').eq('active', true).order('sort'),
    // 부서원(부서 안 보고) 보고는 부서장만 본다: 대표님 요약에 넣지 않는다
    service.from('daily_reports').select('date, department_id, site_id, content').gte('date', from).lte('date', to).eq('internal', false).neq('content', '').order('date'),
    service.from('entries').select('kind, department_id, site_id, content').eq('week_id', weekId).eq('internal', false).neq('content', ''),
    service.from('sites').select('id, name'),
  ]);
  const siteName = new Map((sites ?? []).map((s) => [s.id, s.name]));
  const jobs = (depts ?? []).map((d) => {
    const lines = [
      ...(daily ?? []).filter((r) => r.department_id === d.id).map((r) => `[일일보고 ${r.date}${r.site_id ? ` · ${siteName.get(r.site_id) ?? '현장'}` : ''}]\n${plainText(r.content)}`),
      ...(entries ?? []).filter((e) => e.department_id === d.id).map((e) => `[주간보고${e.kind === 'site' && e.site_id ? ` · ${siteName.get(e.site_id) ?? '현장'}` : ' · 부서 업무'}]\n${plainText(e.content)}`),
    ].filter((l) => l.split('\n').slice(1).join('').trim());
    return { d, lines };
  });
  const todo = jobs.filter((j) => j.lines.length);
  const empty = jobs.filter((j) => !j.lines.length).map((j) => j.d.id);
  if (empty.length) await service.from('work_analyses').delete().eq('week_id', weekId).in('department_id', empty);
  if (!todo.length) {
    await service.from('work_runs').upsert({ week_id: weekId, status: 'done', total: 0, done: 0, error: null, batch_id: null, meta: {}, started_at: new Date().toISOString(), finished_at: new Date().toISOString() });
    return json({ started: false, total: 0 });
  }

  const period = `${from} ~ ${addDays(weekId, -2)}`;
  // 예산으로 모델 고르기: Opus로 해도 예산의 90% 안이면 Opus, 아니면 Sonnet(95% 안), 그래도 넘치면 이번 주는 쉰다
  const budget = await budgetState(service);
  const { data: past } = await service.from('ai_usage').select('output_tokens, units').eq('feature', 'workmap').order('at', { ascending: false }).limit(5);
  const outPerDept = past?.length ? past.reduce((n: number, r: { output_tokens: number; units: number }) => n + r.output_tokens / Math.max(1, r.units), 0) / past.length : 15000;
  const inTokens = todo.reduce((n, j) => n + Math.min(150_000, j.lines.join('\n').length) / 1.2 + 3500, 0);
  const est = (m: string) => costUsd(m, inTokens, outPerDept * todo.length * 1.2, true);
  const model = budget.spentUsd + est(WORKMAP_MODEL) <= budget.capUsd * 0.9 ? WORKMAP_MODEL
    : budget.spentUsd + est('claude-sonnet-5-5') <= budget.capUsd * 0.95 ? 'claude-sonnet-5-5' : null;
  if (!model) {
    const msg = `이번 달 AI 예산이 부족해 분석을 쉬었습니다 (사용 ${won(budget.spentUsd, budget.krwPerUsd)} / 예산 ${won(budget.capUsd, budget.krwPerUsd)}, 이 주 분석 예상 ${won(est('claude-sonnet-5-5'), budget.krwPerUsd)} 이상). 다음 달에 다시 분석하거나 예산을 늘려 주세요.`;
    await service.from('work_runs').upsert({ week_id: weekId, status: 'error', total: todo.length, done: 0, error: msg, batch_id: null, meta: {}, started_at: new Date().toISOString(), finished_at: new Date().toISOString() });
    return json({ error: msg }, 402);
  }
  let batch;
  try {
    batch = await client.messages.batches.create({
      requests: todo.map(({ d, lines }) => {
        // 아주 긴 주는 앞쪽부터 (부서 하나에 보고 원문 약 15만 자까지)
        let used = 0;
        const kept = lines.filter((l) => (used += l.length) <= 150_000);
        return {
          custom_id: d.id,
          params: {
            model,
            max_tokens: 32000,
            system: WORKMAP_SYSTEM,
            output_config: { effort: 'high', format: { type: 'json_schema', schema: WORKMAP_SCHEMA } },
            messages: [{
              role: 'user',
              content: `## 분석 대상\n- 부서: ${d.name}\n- 기간: ${period} (한 주)\n- 보고 ${kept.length}건${kept.length < lines.length ? ` (전체 ${lines.length}건 중 앞쪽)` : ''}\n\n## 보고 원문\n${kept.join('\n---\n')}`,
            }],
          },
        };
      }),
    // deno-lint-ignore no-explicit-any
    } as any);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'AI 사용량이 많아 잠시 후 다시 시도해 주세요.' }, 429);
    if (e instanceof Anthropic.APIError) return json({ error: billingMessage(e.message) ?? `AI 요청이 실패했습니다 (${e.status ?? '연결 오류'}).` }, 502);
    throw e;
  }
  await service.from('work_runs').upsert({
    week_id: weekId, status: 'running', total: todo.length, done: 0, error: null, batch_id: batch.id,
    meta: { ...Object.fromEntries(todo.map(({ d, lines }) => [d.id, lines.length])), model, estimateUsd: est(model) }, started_at: new Date().toISOString(), finished_at: null,
  });
  return json({ started: true, total: todo.length, model });
}

/** 진행 중인 배치 결과를 모아 저장한다 */
async function workmapCollect(service: Db, client: Anthropic) {
  const { data: runs } = await service.from('work_runs').select('week_id, batch_id, total, meta').eq('status', 'running').not('batch_id', 'is', null);
  const out: { weekId: string; status: string; done: number }[] = [];
  for (const run of runs ?? []) {
    try {
      const b = await client.messages.batches.retrieve(run.batch_id);
      const c = b.request_counts;
      const finished = c.succeeded + c.errored + c.canceled + c.expired;
      if (b.processing_status !== 'ended') {
        await service.from('work_runs').update({ done: finished }).eq('week_id', run.week_id);
        out.push({ weekId: run.week_id, status: 'running', done: finished });
        continue;
      }
      const errors: string[] = [];
      let saved = 0;
      const use = { input_tokens: 0, output_tokens: 0 };
      let usedModel = '';
      for await (const r of await client.messages.batches.results(run.batch_id)) {
        if (r.result.type !== 'succeeded') { errors.push(r.result.type); continue; }
        const m = r.result.message;
        use.input_tokens += m.usage.input_tokens + (m.usage.cache_creation_input_tokens ?? 0); use.output_tokens += m.usage.output_tokens; usedModel = m.model;
        if (m.stop_reason !== 'end_turn') { errors.push(String(m.stop_reason)); continue; }
        // deno-lint-ignore no-explicit-any
        const text = m.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('');
        try {
          const result = JSON.parse(text);
          await service.from('work_analyses').upsert({
            week_id: run.week_id, department_id: r.custom_id, report_count: Number((run.meta as Record<string, number>)?.[r.custom_id] ?? 0),
            result, model: m.model, created_at: new Date().toISOString(),
          });
          saved++;
        } catch { errors.push('parse'); }
      }
      if (usedModel) await recordUsage(service, 'workmap', usedModel, use, true, Math.max(1, saved), run.batch_id);
      await service.from('work_runs').update({
        meta: { ...(run.meta as Record<string, unknown>), usageRecorded: true },
        status: saved ? 'done' : 'error', done: run.total, finished_at: new Date().toISOString(),
        error: errors.length ? `${errors.length}개 부서 실패 (${[...new Set(errors)].join(', ')})` : null,
      }).eq('week_id', run.week_id);
      out.push({ weekId: run.week_id, status: saved ? 'done' : 'error', done: run.total });
    } catch (e) {
      out.push({ weekId: run.week_id, status: 'check-failed', done: 0 });
      console.error('workmap collect', run.week_id, e instanceof Error ? e.message : e);
    }
  }
  // 예산 기록이 생기기 전에 끝난 분석의 사용량을 채운다
  const { data: old } = await service.from('work_runs').select('week_id, batch_id, meta').neq('status', 'running').not('batch_id', 'is', null).limit(10);
  for (const run of (old ?? []).filter((r: { meta: Record<string, unknown> }) => !r.meta?.usageRecorded).slice(0, 3)) {
    try {
      const use = { input_tokens: 0, output_tokens: 0 };
      let usedModel = '';
      let n = 0;
      for await (const r of await client.messages.batches.results(run.batch_id)) {
        if (r.result.type !== 'succeeded') continue;
        const m = r.result.message;
        use.input_tokens += m.usage.input_tokens + (m.usage.cache_creation_input_tokens ?? 0); use.output_tokens += m.usage.output_tokens; usedModel = m.model; n++;
      }
      if (usedModel) await recordUsage(service, 'workmap', usedModel, use, true, Math.max(1, n), run.batch_id);
      await service.from('work_runs').update({ meta: { ...(run.meta ?? {}), usageRecorded: true } }).eq('week_id', run.week_id);
    } catch (e) { console.error('workmap usage backfill', e instanceof Error ? e.message : e); }
  }
  return { runs: out };
}

/* ───────────── 업무 분석 3단계: 요청할 때만, 최소 4주 기간 분석 ───────────── */
// 1) 주마다 부서 보고를 Haiku가 '한 일 목록'으로 줄여 work_digests에 보관 (한 번 만든 주는 다시 쓰지 않음, 보고 수가 바뀌면 다시)
// 2) 기간 안의 요약을 모아 부서마다 한 번 본 분석 (기본 Sonnet, 정밀 분석만 Opus) — 둘 다 Message Batches(요금 절반)
// 3) 끝나면 여러 부서의 'SD오피스 기능' 개선안을 하나의 목록으로 합친다 (작은 요청 한 번)
// 보고 쓰는 방식이 아니라 부서의 실제 일을 줄이거나 대신할 방법만 찾는다

const DIGEST_MODEL = 'claude-haiku-5-5';
const PERIOD_MODEL = 'claude-sonnet-5-5';
const DEEP_MODEL = 'claude-opus-5-5';
const MIN_PERIOD_WEEKS = 4;
const MIN_PERIOD_REPORTS = 4;

const DIGEST_SYSTEM = `건설사 한 부서의 한 주치 보고(일일보고·주간보고) 원문을 읽고, 이 부서가 실제로 한 "일"만 짧은 목록으로 정리합니다.
- 한 줄에 일 하나: 일 이름 | 이번 주 횟수 | 쓴 도구·문서(엑셀·한글·PDF·카톡·전화·현장 방문 등 보고에 나온 것만) | 결과물 | 걸린 점(지연·재작업·기다림·옮겨 적기, 있을 때만) | "짧은 원문 인용"
- 일 이름은 구체적으로 씁니다 (예: 협력업체 기성 서류 검토, 레미콘 수급 확인, 감리 지적 사항 조치). 같은 일은 합치고 횟수를 셉니다.
- 보고를 잘 썼는지, 양식, 성실도는 평가하지 않습니다. 사람 이름은 빼고 "담당"으로 씁니다.
- 최대 25줄. 목록만 출력합니다.`;

const PERIOD_SYSTEM = `당신은 건설업 전문 경영 컨설턴트이자 업무 자동화 설계자입니다.
고객사는 교회 건축 전문 종합건설사입니다. 경영진은 부서마다 실제로 하는 일을 보고, 그 일을 더 빠르게 하거나 AI·시스템으로 대신할 방법을 찾아 실제로 바꾸려 합니다.

## 입력
한 부서의 여러 주(최소 4주) 업무 요약입니다. 각 주는 그 주 보고에서 뽑은 "한 일 목록"(일 | 횟수 | 도구 | 결과물 | 걸린 점 | 원문 인용)입니다.

## 가장 중요한 규칙
- 분석 대상은 "보고"가 아니라 보고에 적힌 "일"입니다. 보고 양식·보고 방법·보고 품질·보고 시간 단축·보고 통일 같은 제안은 절대 하지 마세요. 보고가 부실하다는 지적도 하지 마세요.
- 여러 주에 걸쳐 반복되는 일을 먼저 봅니다. 한 번만 나온 일은 뒤로 미룹니다. times는 기간 전체 횟수, weeks는 나온 주 수입니다.
- 모든 판단은 요약에 실제로 있는 일에 근거합니다. evidence에는 요약의 원문 인용을 그대로 씁니다. 없는 일을 만들어 내지 마세요.
- 추상어 금지: "효율화", "AI 활용", "체계화", "디지털 전환"만 쓰지 말고 항상 무엇을(어떤 문서·데이터), 무엇으로, 언제, 결과물이 무엇인지 씁니다.
- 사람 이름, 개인 평가는 쓰지 않습니다. 부서 단위로만 씁니다. 한국어, 간결한 보고서 문체.

## 해결 방법 (approach)
- system: SD오피스(사내 업무 시스템)에 새 기능을 만드는 방법. 만들 가치가 있으면 적극 제안합니다. system 칸에 "화면 위치 / 넣는 것 / 시스템·AI가 하는 일 / 결과 / 저장·알림"을 한 문단으로 씁니다.
- external: 엑셀·Claude 같은 외부 도구를 쓰는 방법. toolPrompt에 직원이 그대로 복사해 쓸 한국어 프롬프트를 씁니다.
- process: 일하는 순서·역할·양식(업무 서류)을 바꾸는 방법.
- SD오피스에 이미 있는 기능으로 되면 새로 만들자고 하지 말고 existingFeature에 그 기능 이름을 쓰고 어떻게 쓰면 되는지 how에 씁니다. 해당 없으면 빈 문자열.
- SD오피스에 지금 있는 기능: 일일보고(현장 사진), 주간 부서·현장 보고, 대표 지시사항, 캘린더, 부서·현장 채팅방·공지·안전방, 신규 교회건축 문의 카드, 자료실(회의록·공사일보·PDF 보관·내용 검색·AI 요약·질문), 이슈 기록(문제·해결 기록), AI 비서, 사업성 검토(토지·규모·실거래·수지표), 건설 뉴스, 내 메모·할 일 알림, 직원 복지(카페 예약), 푸시 알림, 예약 작업(정해진 시간 자동 실행). Claude API(문서·사진 읽기, 초안, 분류, 요약, 대조)를 붙일 수 있습니다.

## 대체 가능성
서류 작성·옮겨 적기·대조·정리·요약·분류·일정 계산·반복 안내는 full을 먼저 검토하고, 판단은 사람이 하되 준비를 AI가 하면 partial, 법적 책임·서명, 현장 지휘·위험 판단, 건축주·협력업체와의 신뢰·협상, 최종 금액 결정은 human.

## 출력 (짧게, 중복 없이)
- summary: 2~3문장. 이 부서 일의 구조, 가장 시간이 드는 반복 일, 먼저 바꿀 것.
- replaceRate(%), hoursObserved(요약으로 확인되는 주간 업무 시간 추정), hoursSavable(개선안을 모두 적용하면 줄일 주간 시간). 보수적으로.
- tasks: 업무 5~8개. task, category, times, weeks, evidence, tools, output, hoursPerWeek, replaceability, score(0~100), reason(한 문장).
- ideas: 개선안 3~5개, 효과 큰 순서. task, title, level(replace/assist/human), approach, asIs, toBe, how, system, existingFeature, toolPrompt, steps(3~4개, 첫 단계는 이번 주에 할 수 있는 것), hoursSaved, savingsBasis(계산식), errorReduction, effort, impact, risks, kpi. 해당 없는 칸은 빈 문자열.
- humanTasks: 사람이 계속 해야 하는 일 1~3개와 이유.
- ceoPoints: 대표님께 보고·결정할 포인트 1~3개 (투자·인력 재배치·리스크).
- questions: 부서에 확인할 질문 0~3개.`;

const PERIOD_SCHEMA = obj({
  summary: S, replaceRate: I, hoursObserved: N, hoursSavable: N,
  tasks: { type: 'array', items: obj({
    task: S, category: S, times: I, weeks: I, evidence: S, tools: SA, output: S, hoursPerWeek: N,
    replaceability: { type: 'string', enum: ['full', 'partial', 'human'] }, score: I, reason: S,
  }) },
  ideas: { type: 'array', items: obj({
    task: S, title: S, level: { type: 'string', enum: ['replace', 'assist', 'human'] },
    approach: { type: 'string', enum: ['system', 'external', 'process'] },
    asIs: S, toBe: S, how: S, system: S, existingFeature: S, toolPrompt: S, steps: SA,
    hoursSaved: N, savingsBasis: S, errorReduction: S, effort: GRADE, impact: GRADE, risks: S, kpi: S,
  }) },
  humanTasks: { type: 'array', items: obj({ task: S, reason: S }) },
  ceoPoints: SA,
  questions: SA,
});

const FEATURE_SYSTEM = `여러 부서의 업무 분석에서 나온 "SD오피스 새 기능" 제안 목록입니다. 같은 기능이거나 하나로 만들 수 있는 것은 합쳐 3~8개의 기능 목록으로 정리합니다.
- title: 기능 이름 (짧게). where: 붙일 화면. input: 사람이 넣는 것. does: 시스템·AI가 하는 일. output: 결과물. notify: 저장·알림 (없으면 빈 문자열).
- departments: 도움 받는 부서 이름들. hoursSaved: 합친 주간 절감 시간. effort: 만들기 어려움(low/mid/high).
- 효과가 크고 여러 부서에 쓰이는 것부터. 새로 지어내지 말고 받은 제안만 합칩니다. 한국어.`;
const FEATURE_SCHEMA = obj({ features: { type: 'array', items: obj({
  title: S, where: S, input: S, does: S, output: S, notify: S, departments: SA, hoursSaved: N, effort: GRADE,
}) } });

/** 그 날짜가 든 주의 월요일 (YYYY-MM-DD) */
const mondayOf = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); const w = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - w); return d.toISOString().slice(0, 10); };
const weekLabel = (m: string) => { const a = new Date(`${m}T00:00:00Z`), b = new Date(`${addDays(m, 6)}T00:00:00Z`); return `${a.getUTCMonth() + 1}/${a.getUTCDate()}~${b.getUTCMonth() + 1}/${b.getUTCDate()}`; };

interface PeriodDept { id: string; name: string; perWeek: Map<string, string[]>; reports: number }
/** 기간(월요일 ~ 일요일) 안의 부서별·주별 보고 원문. 주간보고는 그 다음 주 월요일에 쓰므로 한 주 뒤 것을 붙인다 */
async function gatherPeriod(service: Db, fromIso: string, toIso: string, deptIds: string[]) {
  const from = mondayOf(fromIso);
  const lastMonday = mondayOf(toIso);
  const weeks: string[] = [];
  for (let w = from; w <= lastMonday; w = addDays(w, 7)) weeks.push(w);
  const to = addDays(lastMonday, 6);
  let dq = service.from('departments').select('id, name').eq('active', true).order('sort');
  if (deptIds.length) dq = dq.in('id', deptIds);
  const [{ data: depts }, { data: daily }, { data: entries }, { data: sites }] = await Promise.all([
    dq,
    service.from('daily_reports').select('date, department_id, site_id, content').gte('date', from).lte('date', to).eq('internal', false).neq('content', '').order('date').limit(20000),
    service.from('entries').select('week_id, kind, department_id, site_id, content').gte('week_id', addDays(from, 7)).lte('week_id', addDays(lastMonday, 7)).eq('internal', false).neq('content', '').limit(20000),
    service.from('sites').select('id, name'),
  ]);
  const siteName = new Map((sites ?? []).map((s) => [s.id, s.name]));
  const out: PeriodDept[] = (depts ?? []).map((d) => ({ id: d.id, name: d.name, perWeek: new Map(weeks.map((w) => [w, [] as string[]])), reports: 0 }));
  const byId = new Map(out.map((d) => [d.id, d]));
  for (const r of daily ?? []) {
    const d = byId.get(r.department_id); if (!d) continue;
    const text = plainText(r.content); if (!text) continue;
    d.perWeek.get(mondayOf(r.date))?.push(`[일일보고 ${r.date}${r.site_id ? ` · ${siteName.get(r.site_id) ?? '현장'}` : ''}]\n${text}`); d.reports++;
  }
  for (const e of entries ?? []) {
    const d = byId.get(e.department_id); if (!d) continue;
    const text = plainText(e.content); if (!text) continue;
    d.perWeek.get(addDays(e.week_id, -7))?.push(`[주간보고${e.kind === 'site' && e.site_id ? ` · ${siteName.get(e.site_id) ?? '현장'}` : ' · 부서 업무'}]\n${text}`); d.reports++;
  }
  return { from, to, weeks, depts: out };
}

async function periodPlan(service: Db, body: Record<string, unknown>) {
  const deptIds = Array.isArray(body.departmentIds) ? (body.departmentIds as unknown[]).map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)) : [];
  const fromIso = String(body.from ?? ''), toIso = String(body.to ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso) || fromIso > toIso) return { error: '분석 기간이 맞지 않습니다.' };
  const g = await gatherPeriod(service, fromIso, toIso, deptIds);
  if (g.weeks.length < MIN_PERIOD_WEEKS) return { error: `분석 기간은 최소 ${MIN_PERIOD_WEEKS}주입니다 (지금 ${g.weeks.length}주).` };
  if (g.weeks.length > 26) return { error: '한 번에 26주(약 6개월)까지 분석할 수 있습니다.' };
  const { data: have } = await service.from('work_digests').select('department_id, week_id, report_count, digest').in('department_id', g.depts.map((d) => d.id)).in('week_id', g.weeks);
  const dig = new Map((have ?? []).map((x) => [`${x.department_id}|${x.week_id}`, x]));
  const deep = body.deep === true;
  const model = deep ? DEEP_MODEL : PERIOD_MODEL;
  const missing: { dept: PeriodDept; week: string; lines: string[] }[] = [];
  let reused = 0;
  let inAnalysis = 0;
  const departments = g.depts.map((d) => {
    const weeksWith = [...d.perWeek.values()].filter((l) => l.length).length;
    const skip = d.reports < MIN_PERIOD_REPORTS ? `보고가 적어 건너뜀 (${d.reports}건)` : null;
    if (!skip) {
      for (const [w, lines] of d.perWeek) {
        if (!lines.length) continue;
        const x = dig.get(`${d.id}|${w}`);
        if (x && x.report_count === lines.length) { reused++; inAnalysis += x.digest.length / 1.2; } else { missing.push({ dept: d, week: w, lines }); inAnalysis += 1500 / 1.2; }
      }
    }
    return { id: d.id, name: d.name, reports: d.reports, weeks: weeksWith, skip };
  });
  const active = departments.filter((d) => !d.skip);
  const digestIn = missing.reduce((n, m) => n + Math.min(60_000, m.lines.join('\n').length) / 1.2 + 500, 0);
  const estUsd = costUsd(DIGEST_MODEL, digestIn, missing.length * 700, true)
    + costUsd(model, inAnalysis + active.length * 3500, active.length * (deep ? 14000 : 6000), true)
    + (active.length > 1 ? costUsd(PERIOD_MODEL, 3000, 2500) : 0);
  const budget = await budgetState(service);
  return {
    plan: {
      from: g.from, to: g.to, weeks: g.weeks.length, departments, newDigests: missing.length, reusedDigests: reused, model,
      estimateKrw: Math.ceil(estUsd * budget.krwPerUsd), leftKrw: Math.max(0, Math.floor((budget.capUsd - budget.spentUsd) * budget.krwPerUsd)),
    },
    g, missing, estUsd, budget, deep, model, active, deptIds,
  };
}

async function periodStart(service: Db, client: Anthropic, body: Record<string, unknown>): Promise<Response> {
  const p = await periodPlan(service, body);
  if ('error' in p) return json({ error: p.error }, 400);
  if (!p.active.length) return json({ error: `기간 안에 보고가 ${MIN_PERIOD_REPORTS}건 이상인 부서가 없습니다.` }, 400);
  if (p.budget.spentUsd + p.estUsd > p.budget.capUsd) return json({ error: `이번 달 AI 예산이 모자랍니다. 예상 ${p.plan.estimateKrw.toLocaleString('ko-KR')}원 · 남은 예산 ${p.plan.leftKrw.toLocaleString('ko-KR')}원. 예산을 늘리거나 기간·부서를 줄여 주세요.` }, 402);
  const { data: busy } = await service.from('work_jobs').select('id').in('status', ['digesting', 'running']).limit(1);
  if (busy?.length) return json({ error: '이미 진행 중인 분석이 있습니다. 끝난 뒤 다시 시작해 주세요.' }, 409);
  const counts = Object.fromEntries(p.g.depts.flatMap((d) => [...d.perWeek].map(([w, l]) => [`${d.id}|${w}`, l.length])));
  const meta = { counts, active: p.active.map((d) => d.id), reports: Object.fromEntries(p.active.map((d) => [d.id, d.reports])), weeks: p.g.weeks, estimateUsd: p.estUsd, estimateKrw: p.plan.estimateKrw };
  const { data: job, error } = await service.from('work_jobs').insert({
    period_from: p.g.from, period_to: p.g.to, department_ids: p.deptIds, deep: p.deep,
    status: p.missing.length ? 'digesting' : 'running', total: p.missing.length || p.active.length, done: 0, model: p.model, meta,
  }).select().single();
  if (error || !job) return json({ error: '분석을 기록하지 못했습니다.' }, 500);
  try {
    if (p.missing.length) {
      const batch = await client.messages.batches.create({ requests: p.missing.map((m) => ({
        custom_id: `${m.dept.id}|${m.week}`,
        params: { model: DIGEST_MODEL, max_tokens: 1500, system: DIGEST_SYSTEM, messages: [{ role: 'user', content: `부서: ${m.dept.name}\n기간: ${weekLabel(m.week)} (한 주)\n\n${m.lines.join('\n---\n').slice(0, 60_000)}` }] },
      })) } as never);
      await service.from('work_jobs').update({ batch_id: batch.id }).eq('id', job.id);
    } else await submitPeriodAnalysis(service, client, job);
  } catch (e) {
    const msg = e instanceof Anthropic.APIError ? billingMessage(e.message) ?? `AI 요청이 실패했습니다 (${e.status ?? '연결 오류'}).` : e instanceof Error ? e.message : '분석을 시작하지 못했습니다.';
    await service.from('work_jobs').update({ status: 'error', error: msg, finished_at: new Date().toISOString() }).eq('id', job.id);
    return json({ error: msg }, 502);
  }
  const { data: fresh } = await service.from('work_jobs').select('*').eq('id', job.id).single();
  return json({ job: fresh });
}

/** 요약을 모아 부서마다 본 분석을 보낸다 */
// deno-lint-ignore no-explicit-any
async function submitPeriodAnalysis(service: Db, client: Anthropic, job: any) {
  const meta = job.meta as { active: string[]; weeks: string[]; counts: Record<string, number> };
  const [{ data: digs }, { data: depts }] = await Promise.all([
    service.from('work_digests').select('department_id, week_id, report_count, digest').in('department_id', meta.active).in('week_id', meta.weeks),
    service.from('departments').select('id, name').in('id', meta.active),
  ]);
  const name = new Map((depts ?? []).map((d) => [d.id, d.name]));
  const deep = !!job.deep;
  const requests = meta.active.map((id) => {
    const parts = meta.weeks.map((w) => {
      const x = (digs ?? []).find((g) => g.department_id === id && g.week_id === w);
      return x ? `### ${weekLabel(w)} (보고 ${x.report_count}건)\n${x.digest}` : `### ${weekLabel(w)}\n(보고 없음)`;
    });
    return {
      custom_id: id,
      params: {
        model: deep ? DEEP_MODEL : PERIOD_MODEL, max_tokens: deep ? 24000 : 12000, system: PERIOD_SYSTEM,
        output_config: { effort: deep ? 'high' : 'medium', format: { type: 'json_schema', schema: PERIOD_SCHEMA } },
        messages: [{ role: 'user', content: `## 분석 대상\n- 부서: ${name.get(id) ?? ''}\n- 기간: ${weekLabel(meta.weeks[0]).split('~')[0]} ~ ${weekLabel(meta.weeks[meta.weeks.length - 1]).split('~')[1]} (${meta.weeks.length}주)\n\n## 주별 업무 요약\n${parts.join('\n\n')}` }],
      },
    };
  });
  const batch = await client.messages.batches.create({ requests } as never);
  await service.from('work_jobs').update({ status: 'running', batch_id: batch.id, total: requests.length, done: 0 }).eq('id', job.id);
}

/** 진행 중인 기간 분석: 요약 단계 → 본 분석 단계 → 기능 합치기 */
async function collectPeriodJobs(service: Db, client: Anthropic) {
  const { data: jobs } = await service.from('work_jobs').select('*').in('status', ['digesting', 'running']).not('batch_id', 'is', null);
  const out: { id: string; status: string; done: number }[] = [];
  for (const job of jobs ?? []) {
    try {
      const b = await client.messages.batches.retrieve(job.batch_id);
      const c = b.request_counts;
      const finished = c.succeeded + c.errored + c.canceled + c.expired;
      if (b.processing_status !== 'ended') { await service.from('work_jobs').update({ done: finished }).eq('id', job.id); out.push({ id: job.id, status: job.status, done: finished }); continue; }
      const use = { input_tokens: 0, output_tokens: 0 };
      let usedModel = '';
      const errors: string[] = [];
      let saved = 0;
      const meta = job.meta as { counts: Record<string, number>; reports: Record<string, number> };
      for await (const r of await client.messages.batches.results(job.batch_id)) {
        if (r.result.type !== 'succeeded') { errors.push(r.result.type); continue; }
        const m = r.result.message;
        use.input_tokens += m.usage.input_tokens + (m.usage.cache_creation_input_tokens ?? 0); use.output_tokens += m.usage.output_tokens; usedModel = m.model;
        // deno-lint-ignore no-explicit-any
        const text = m.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('').trim();
        if (job.status === 'digesting') {
          if (!text) { errors.push('empty'); continue; }
          const [dept, week] = r.custom_id.split('|');
          await service.from('work_digests').upsert({ department_id: dept, week_id: week, report_count: Number(meta.counts?.[r.custom_id] ?? 0), digest: text.slice(0, 6000), model: m.model, created_at: new Date().toISOString() });
          saved++;
        } else {
          if (m.stop_reason !== 'end_turn') { errors.push(String(m.stop_reason)); continue; }
          try {
            const result = JSON.parse(text);
            await service.from('work_job_results').upsert({ job_id: job.id, department_id: r.custom_id, report_count: Number(meta.reports?.[r.custom_id] ?? 0), result, model: m.model, created_at: new Date().toISOString() });
            saved++;
          } catch { errors.push('parse'); }
        }
      }
      if (usedModel) await recordUsage(service, job.status === 'digesting' ? 'workmap-digest' : 'workmap', usedModel, use, true, Math.max(1, saved), job.batch_id);
      if (job.status === 'digesting') {
        await submitPeriodAnalysis(service, client, job);
        out.push({ id: job.id, status: 'running', done: 0 });
        continue;
      }
      // 본 분석 끝: 여러 부서의 시스템 기능 제안을 하나로
      let features: unknown[] = [];
      if (saved) {
        const [{ data: res }, { data: depts }] = await Promise.all([
          service.from('work_job_results').select('department_id, result').eq('job_id', job.id),
          service.from('departments').select('id, name'),
        ]);
        const name = new Map((depts ?? []).map((d) => [d.id, d.name]));
        // deno-lint-ignore no-explicit-any
        const sys = (res ?? []).flatMap((x: any) => ((x.result?.ideas ?? []) as any[]).filter((i) => i.approach === 'system' && !i.existingFeature).map((i) => `- [${name.get(x.department_id) ?? ''}] ${i.title} · ${i.system} · 주 ${i.hoursSaved}시간 · 난이도 ${i.effort}`));
        if (sys.length) {
          try {
            const msg = await client.messages.create({
              model: PERIOD_MODEL, max_tokens: 4000, system: FEATURE_SYSTEM,
              output_config: { format: { type: 'json_schema', schema: FEATURE_SCHEMA } },
              messages: [{ role: 'user', content: sys.join('\n') }],
            } as never) as unknown as { model: string; usage: { input_tokens: number; output_tokens: number }; content: { type: string; text?: string }[] };
            await recordUsage(service, 'workmap-feature', msg.model, msg.usage, false, 1, job.id);
            features = JSON.parse(msg.content.filter((x) => x.type === 'text').map((x) => x.text ?? '').join('')).features ?? [];
          } catch (e) { console.error('workmap features', e instanceof Error ? e.message : e); }
        }
      }
      await service.from('work_jobs').update({
        status: saved ? 'done' : 'error', done: job.total, features, finished_at: new Date().toISOString(),
        error: errors.length ? `${errors.length}개 부서 실패 (${[...new Set(errors)].join(', ')})` : null,
      }).eq('id', job.id);
      out.push({ id: job.id, status: saved ? 'done' : 'error', done: job.total });
    } catch (e) {
      out.push({ id: job.id, status: 'check-failed', done: 0 });
      console.error('workmap period collect', job.id, e instanceof Error ? e.message : e);
    }
  }
  return out;
}

/* ───────────── 자료실 AI (mode 'library-ask' / 'library-summary') ───────────── */
// 전체 자료실 권한(대표·관리자·권한 받은 사람)만. 1:1 대화 파일은 넣지 않는다. 월 예산 안에서 Sonnet, 모자라면 Haiku.

const LIB_ASK_SCHEMA = obj({ answer: S, sourceIds: SA });
const LIB_STOP = /^(정리|정리해|해줘|찾아|찾아줘|관련|자료|서류|내용|알려|알려줘|어떻게|무엇|뭐|모두|전부|좀|대한|있는|했어|됐어|있어|보여|보여줘|요약|요약해)$/;

async function library(service: Db, body: Record<string, unknown>, authHeader: string): Promise<Response> {
  const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: auth } = await caller.auth.getUser();
  if (!auth.user) return json({ error: '로그인이 필요합니다.' }, 401);
  const { data: allowed } = await caller.rpc('can_see_archive');
  if (allowed !== true) return json({ error: '자료실 AI는 대표님·관리자·권한 받은 사람만 쓸 수 있습니다.' }, 403);
  const { data: aiRow } = await service.from('app_settings').select('value').eq('key', 'ai_enabled').maybeSingle();
  if ((aiRow?.value as Record<string, boolean> | null)?.master === false) return json({ error: '관리자가 AI 기능을 꺼 두었습니다.' }, 403);
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ error: 'AI용 API 키가 아직 설정되지 않았습니다.' }, 503);
  const client = new Anthropic({ apiKey });
  const budget = await budgetState(service);
  // 예산: Sonnet으로 해도 95% 안이면 Sonnet, 아니면 Haiku, 그것도 넘치면 쉰다
  const pick = (inTok: number, outTok: number) => budget.spentUsd + costUsd('claude-sonnet-5-5', inTok, outTok) <= budget.capUsd * 0.95 ? 'claude-sonnet-5-5'
    : budget.spentUsd + costUsd('claude-haiku-5-5', inTok, outTok) <= budget.capUsd ? 'claude-haiku-5-5' : null;
  const noBudget = () => json({ error: `이번 달 AI 예산(${won(budget.capUsd, budget.krwPerUsd)})을 거의 다 써서 AI 기능을 쉬고 있습니다. 바로 검색은 계속 쓸 수 있습니다.` }, 402);
  const call = async (model: string, system: string, user: string, schema?: unknown) => {
    // deno-lint-ignore no-explicit-any
    const req: any = { model, max_tokens: 8000, system, messages: [{ role: 'user', content: user }], output_config: { effort: 'low', ...(schema ? { format: { type: 'json_schema', schema } } : {}) } };
    const res = model === 'claude-haiku-5-5' ? await client.messages.create(req) : await client.beta.messages.create({ ...req, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
    await recordUsage(service, String(body.mode), res.model, res.usage).catch(() => undefined);
    if (res.stop_reason === 'refusal') throw new Error('refusal');
    // deno-lint-ignore no-explicit-any
    return { text: res.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join(''), model: res.model };
  };
  // 경로 → 글자·이름 (1:1 대화 파일은 뺀다)
  const { data: rooms } = await service.from('chat_rooms').select('id, name, kind, site_id');
  const roomOf = new Map((rooms ?? []).map((r: { id: string; name: string; kind: string; site_id: string | null }) => [r.id, r]));
  const { data: sites } = await service.from('sites').select('id, name');
  const siteName = new Map((sites ?? []).map((s: { id: string; name: string }) => [s.id, s.name]));

  try {
    if (body.mode === 'library-summary') {
      const path = String(body.path ?? '');
      if (!path) return json({ error: '자료를 찾을 수 없습니다.' }, 400);
      const { data: cached } = await service.from('file_summaries').select('summary').eq('path', path).maybeSingle();
      if (cached?.summary) return json({ summary: cached.summary, cached: true });
      const [{ data: ft }, { data: sd }] = await Promise.all([
        service.from('file_texts').select('text, room_id').eq('path', path).maybeSingle(),
        service.from('site_docs').select('text, title, category').eq('storage_path', path).maybeSingle(),
      ]);
      if (ft?.room_id && roomOf.get(ft.room_id)?.kind === 'dm') return json({ error: '1:1 대화의 파일은 요약하지 않습니다.' }, 403);
      const text = String(ft?.text || sd?.text || '').trim();
      if (!text) return json({ error: '이 자료에는 읽을 수 있는 글자가 없습니다. (사진·스캔본·옛 한글 파일은 글자를 읽지 못합니다)' }, 422);
      const body_ = text.slice(0, 60000);
      const model = pick(body_.length / 1.2 + 800, 1500);
      if (!model) return noBudget();
      const r = await call(model, '당신은 건설회사(교회 건축 종합건설사) 경영진을 돕는 비서입니다. 자료를 읽고 바쁜 대표님이 1분 안에 파악하도록 요약합니다.',
        `아래 자료(${String(body.name ?? sd?.title ?? '')})를 한국어로 요약해 주세요.
- 맨 위에 한 줄 요약
- 이어서 "• " 글머리표로 5~10줄: 결정사항, 일정·기한, 수량·금액, 해야 할 일(누가/언제), 위험·문제점 순서로, 자료에 있는 것만
- 자료에 없는 내용은 쓰지 말고, 사람 평가는 하지 마세요.

자료:
${body_}`);
      const summary = r.text.trim();
      await service.from('file_summaries').upsert({ path, summary, model: r.model });
      return json({ summary, model: r.model });
    }

    // library-ask
    const question = String(body.question ?? '').trim().slice(0, 500);
    if (!question) return json({ error: '물어볼 내용을 써 주세요.' }, 400);
    const words = question.replace(/[?.,!·~"'()]/g, ' ').split(/\s+/)
      .map((w) => w.replace(/(을|를|이|가|은|는|의|에|와|과|도|로|으로|에서|해줘|줘|까지|부터)$/, ''))
      .filter((w) => w.length >= 2 && !LIB_STOP.test(w));
    const [{ data: docs }, { data: fts }] = await Promise.all([
      service.from('site_docs').select('id, title, category, doc_date, site_id, storage_path, text, message_id, created_at').order('created_at', { ascending: false }).limit(600),
      service.from('file_texts').select('path, text, room_id, message_id, created_at').order('created_at', { ascending: false }).limit(600),
    ]);
    const msgIds = [...new Set((fts ?? []).map((f: { message_id: string }) => f.message_id).filter(Boolean))];
    const { data: msgs } = msgIds.length ? await service.from('chat_messages').select('id, attachments, created_at').in('id', msgIds) : { data: [] };
    const nameOf = new Map<string, string>();
    (msgs ?? []).forEach((m: { attachments: { path: string; name: string }[] }) => (m.attachments ?? []).forEach((a) => nameOf.set(a.path, a.name)));
    type Cand = { id: string; head: string; text: string; at: string };
    const cands: Cand[] = [];
    const seen = new Set<string>();
    for (const d of docs ?? []) {
      seen.add(d.storage_path);
      cands.push({ id: d.storage_path, at: d.created_at, text: String(d.text ?? ''),
        head: `${d.category} · ${d.title} · ${siteName.get(d.site_id) ?? '현장'} · ${d.doc_date}` });
    }
    for (const f of fts ?? []) {
      const room = roomOf.get(f.room_id) as { kind: string; name: string; site_id: string | null } | undefined;
      if (!room || room.kind === 'dm' || seen.has(f.path)) continue;
      cands.push({ id: f.path, at: f.created_at, text: String(f.text ?? ''),
        head: `채팅 파일 · ${nameOf.get(f.path) ?? '파일'} · ${room.site_id ? siteName.get(room.site_id) ?? room.name : room.name} · ${String(f.created_at).slice(0, 10)}` });
    }
    const score = (c: Cand) => words.reduce((n, w) => n + (c.head.includes(w) ? 3 : 0) + (c.text.includes(w) ? 2 : 0), 0);
    let chosen = cands.map((c) => ({ c, s: score(c) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.c.at.localeCompare(a.c.at)).slice(0, 12).map((x) => x.c);
    if (!chosen.length) chosen = [...cands].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
    let used = 0;
    const context = chosen.map((c) => {
      const room = Math.max(0, 80_000 - used);
      const t = c.text.slice(0, Math.min(8000, room));
      used += t.length;
      return `[id: ${c.id}] ${c.head}\n${t || '(본문 글자 없음)'}`;
    }).join('\n\n---\n\n');
    if (!cands.length) return json({ answer: '아직 자료실에 글자를 읽어 둔 자료가 없습니다. 현장 서류나 PDF·엑셀 파일이 올라오면 물어볼 수 있습니다.', sourceIds: [] });
    const model = pick((context.length + question.length) / 1.2 + 1500, 2500);
    if (!model) return noBudget();
    const r = await call(model,
      '당신은 건설회사(교회 건축 종합건설사)의 자료실 담당 비서입니다. 대표님·관리자의 질문에, 주어진 자료에 근거해서만 한국어로 답합니다.',
      `질문: ${question}

규칙
- 아래 자료에 있는 내용만 근거로 답합니다. 없으면 "자료에서 찾지 못했습니다"라고 하고, 어떤 자료를 더 올리면 되는지 한 줄 덧붙입니다.
- 결론을 먼저 1~2문장으로, 이어서 필요한 만큼 "• " 글머리표로 정리합니다 (날짜·현장·수량·금액·결정사항·할 일을 구체적으로).
- 각 내용 끝에 근거 자료를 (자료 이름, 날짜)로 짧게 붙입니다.
- sourceIds에는 실제로 근거로 쓴 자료의 [id: ...] 값만 넣습니다.

자료 (${chosen.length}건)
${context}`, LIB_ASK_SCHEMA);
    const a = JSON.parse(r.text) as { answer: string; sourceIds: string[] };
    const valid = new Set(chosen.map((c) => c.id));
    return json({ answer: a.answer, sourceIds: (a.sourceIds ?? []).filter((x) => valid.has(x)), model: r.model });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'AI 사용량이 많아 잠시 후 다시 시도해 주세요.' }, 429);
    if (e instanceof Anthropic.APIError) {
      return json({ error: billingMessage(e.message) ?? `AI 요청이 실패했습니다 (${e.status ?? '연결 오류'}).`, detail: e.message.slice(0, 200) }, 502);
    }
    if (e instanceof Error && e.message === 'refusal') return json({ error: 'AI가 이 요청에 답하지 않았습니다. 질문을 바꿔 보세요.' }, 422);
    if (e instanceof SyntaxError) return json({ error: '답을 읽지 못했습니다. 다시 물어봐 주세요.' }, 502);
    throw e;
  }
}

/* ───────────── 이슈 기록장 (mode 'issues-scan' / 'issues-step') ───────────── */
// 일일·주간보고를 7일씩 읽어 "이슈 후보"(문제 → 진행 → 해결)를 만든다. 관리자가 확인한 것만 기록장에 들어간다.
// 'issues-scan'은 읽을 기간을 등록만 하고, 'issues-step'이 한 번에 7일씩 읽는다 (화면이 기다리는 동안 + 5분마다 예약 작업).
// 사람 이름은 AI에 보내지 않는다(부서·현장만). 찐관리자(admin 계정) 또는 예약 작업(비밀값)만 부를 수 있다.

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const ISSUE_CATS = ['complaint', 'defect', 'safety', 'client', 'design', 'material', 'schedule', 'cost', 'etc'];
const ISSUES_SCHEMA = obj({
  items: { type: 'array', items: obj({
    target: S, title: S, category: { type: 'string', enum: ISSUE_CATS }, site: S,
    events: { type: 'array', items: obj({ ref: S, kind: { type: 'string', enum: ['open', 'progress', 'resolve'] }, text: S, quote: S }) },
    resolution: S, lesson: S,
  }) },
});

const ISSUES_SYSTEM = `당신은 종합건설사(교회 건축 전문) 경영지원팀의 기록 담당입니다. 직원들의 일일·주간 업무보고를 읽고,
회사가 나중에 "그때 이 문제를 어떻게 해결했지?"를 찾아볼 수 있도록 '이슈'(문제·사건)를 뽑아 정리합니다.

## 이슈로 뽑는 것
- 계획대로 되지 않았거나 대응이 필요한 일: 민원, 하자·품질 문제, 안전 지적·사고, 발주처·감리 지적·요구·결정 지연, 설계변경·대체 자재, 자재·장비 수급 문제, 공정 지연·일정 차질, 기성·비용·추가공사 문제
- 보고에 "필요", "지연", "지적", "민원", "보완", "문제", "누락", "변경", "협의 중", "확인 필요" 같은 신호가 있으면 살펴봅니다
## 뽑지 않는 것
- 평소 업무(타설 완료, 회의 참석, 서류 작성, 자재 반입 확인처럼 문제없이 진행된 일)
- 사람에 대한 평가나 근태
- 보고에 근거가 없는 추측

## 이어 붙이기 (가장 중요)
- 아래 "기존 이슈"(I로 시작)와 "확인 대기 후보"(C로 시작)에 같은 문제가 있으면 새로 만들지 말고 target에 그 번호(I3, C2 등)를 적고 새 내용만 events에 넣습니다.
- 같은 현장·같은 문제인지 신중히 봅니다. 현장이 다르면 다른 이슈입니다.
- 새 이슈면 target은 빈 문자열입니다. 이번 보고 안에서 같은 문제가 여러 날 나오면 하나의 이슈로 묶어 events를 날짜순으로 넣습니다.

## 칸 쓰는 법
- title: 무엇이 문제인지 20자 안팎 (예: "레미콘 수급 불안 (3층 슬래브)", "야간 소음 민원")
- category: complaint 민원 / defect 하자·품질 / safety 안전 / client 발주처·감리 / design 설계변경 / material 자재·장비 / schedule 공정·일정 / cost 기성·비용 / etc 기타
- site: 아래 현장 목록의 번호(S1 등). 현장과 상관없으면 빈 문자열
- events: 보고 하나당 하나. ref는 보고 번호(R12), kind는 open(처음 생김) / progress(대응·진행) / resolve(해결됨), text는 한 줄 요약, quote는 보고 원문을 짧게 그대로
- resolution: resolve가 있을 때만, 어떻게 해결했는지 보고에 근거해 1~2문장. 없으면 빈 문자열
- lesson: 해결된 이슈에서 다음에 참고할 점이 보고에서 분명히 보일 때만 1문장. 없으면 빈 문자열
- 이슈가 없으면 items는 빈 배열입니다. 억지로 만들지 마세요.
- 한국어로 간결하게 씁니다.`;

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const todayKst = () => ymd(new Date(Date.now() + 9 * 3600000));

async function issuesScan(service: Db, body: Record<string, unknown>): Promise<Response> {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  let from = String(body.from ?? '');
  let to = String(body.to ?? '');
  if (!re.test(from) || !re.test(to) || from > to) return json({ error: '읽을 기간이 맞지 않습니다.' }, 400);
  // 일일보고는 그날까지 고칠 수 있어서 어제까지만 읽는다
  const yesterday = addDays(todayKst(), -1);
  if (to > yesterday) to = yesterday;
  if (from > to) return json({ started: false, nothing: true });
  const { data: running } = await service.from('issue_scans').select('id').eq('status', 'running').limit(1);
  if (running?.length) return json({ started: false, running: true });
  const { data: done } = await service.from('issue_scan_days').select('date').gte('date', from).lte('date', to);
  const have = new Set((done ?? []).map((r: { date: string }) => r.date));
  while (from <= to && have.has(from)) from = addDays(from, 1);
  if (from > to) return json({ started: false, nothing: true });
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  await service.from('issue_scans').insert({ from_date: from, to_date: to, next_date: from, status: 'running', total: Math.ceil(days / 7) });
  // 예약 작업(밤)은 바로 한 구간 읽는다. 화면은 issues-step을 따로 부른다
  if (body.nightly) return issuesStep(service);
  return json({ started: true, total: Math.ceil(days / 7) });
}

async function issuesStep(service: Db): Promise<Response> {
  const { data: runs } = await service.from('issue_scans').select('*').eq('status', 'running').order('started_at').limit(1);
  const run = runs?.[0];
  if (!run) return json({ idle: true });
  // 다른 요청이 읽고 있으면 기다린다 (4분 넘게 소식이 없으면 이어받는다)
  const stale = new Date(Date.now() - 4 * 60000).toISOString();
  const { data: claimed } = await service.from('issue_scans').update({ step_at: new Date().toISOString() })
    .eq('id', run.id).eq('status', 'running').or(`step_at.is.null,step_at.lt."${stale}"`).select('id');
  if (!claimed?.length) return json({ busy: true });
  const fail = async (msg: string, status = 502) => {
    await service.from('issue_scans').update({ status: 'error', error: msg, finished_at: new Date().toISOString() }).eq('id', run.id);
    return json({ error: msg }, status);
  };

  const d0 = String(run.next_date);
  const d1 = addDays(d0, 6) < run.to_date ? addDays(d0, 6) : String(run.to_date);
  const { data: scanned } = await service.from('issue_scan_days').select('date').gte('date', d0).lte('date', d1);
  const skip = new Set((scanned ?? []).map((r: { date: string }) => r.date));
  const dates: string[] = [];
  for (let d = d0; d <= d1; d = addDays(d, 1)) if (!skip.has(d)) dates.push(d);
  const advance = async (found: number, model: string | null) => {
    if (dates.length) await service.from('issue_scan_days').upsert(dates.map((date) => ({ date })));
    const next = addDays(d1, 1);
    const fin = next > run.to_date;
    await service.from('issue_scans').update({
      next_date: fin ? run.to_date : next, done: run.done + 1, found: run.found + found, model: model ?? run.model, step_at: null,
      ...(fin ? { status: 'done', finished_at: new Date().toISOString() } : {}),
    }).eq('id', run.id);
    return json({ done: run.done + 1, total: run.total, found, finished: fin });
  };
  if (!dates.length) return advance(0, null);

  const [{ data: daily }, { data: entries }, { data: sites }, { data: depts }, { data: issues }, { data: cands }] = await Promise.all([
    service.from('daily_reports').select('id, date, author_id, department_id, site_id, content').in('date', dates).neq('content', '').order('date'),
    service.from('entries').select('id, week_id, kind, author_id, writers, department_id, site_id, content').in('week_id', dates).neq('content', ''),
    service.from('sites').select('id, name'),
    service.from('departments').select('id, name'),
    service.from('issues').select('id, title, category, site_id, status, closed_on, events').or(`status.eq.open,closed_on.gte.${addDays(d0, -30)}`).order('updated_at', { ascending: false }).limit(80),
    service.from('issue_candidates').select('id, title, category, site_id, events, target_issue_id').eq('status', 'pending').is('target_issue_id', null).order('created_at', { ascending: false }).limit(60),
  ]);
  type Rep = { ref: string; id: string; kind: 'daily' | 'weekly'; date: string; memberId: string | null; siteId: string | null; departmentId: string | null; content: string };
  const reps: Rep[] = [
    ...(daily ?? []).map((r: Row) => ({ id: r.id, kind: 'daily' as const, date: r.date, memberId: r.author_id, siteId: r.site_id, departmentId: r.department_id, content: plainText(r.content) })),
    ...(entries ?? []).map((e: Row) => ({ id: e.id, kind: 'weekly' as const, date: e.week_id, memberId: e.kind === 'dept' ? e.author_id : (e.writers?.[0] ?? e.author_id ?? null), siteId: e.site_id, departmentId: e.department_id, content: plainText(e.content) })),
  ].filter((r) => r.content).map((r, i) => ({ ...r, ref: `R${i + 1}` }));
  if (!reps.length) return advance(0, null);

  const siteList = (sites ?? []) as Row[];
  const siteRef = new Map(siteList.map((s, i) => [s.id, `S${i + 1}`]));
  const siteByRef = new Map(siteList.map((s, i) => [`S${i + 1}`, s.id as string]));
  const siteName = new Map(siteList.map((s) => [s.id, s.name as string]));
  const deptName = new Map(((depts ?? []) as Row[]).map((d) => [d.id, d.name as string]));
  const catLabel: Record<string, string> = { complaint: '민원', defect: '하자·품질', safety: '안전', client: '발주처·감리', design: '설계변경', material: '자재·장비', schedule: '공정·일정', cost: '기성·비용', etc: '기타' };
  const lastText = (evs: Row[]) => { const e = (evs ?? []).at(-1); return e ? `${String(e.date).slice(5)} ${e.text}` : ''; };
  const iss = ((issues ?? []) as Row[]).map((x, i) => ({ ref: `I${i + 1}`, row: x }));
  const cds = ((cands ?? []) as Row[]).map((x, i) => ({ ref: `C${i + 1}`, row: x }));

  let used = 0;
  const kept = reps.filter((r) => (used += r.content.length + 60) <= 120_000);
  const user = `## 현장 목록
${siteList.map((s) => `${siteRef.get(s.id)} ${s.name}`).join('\n') || '(없음)'}

## 기존 이슈 (최근 진행 중이거나 30일 안에 해결된 것)
${iss.map(({ ref, row }) => `${ref} [${row.status === 'open' ? '진행 중' : '해결'}] ${siteName.get(row.site_id) ?? '현장 없음'} · ${catLabel[row.category] ?? '기타'} · ${row.title} — 마지막: ${lastText(row.events)}`).join('\n') || '(없음)'}

## 확인 대기 후보
${cds.map(({ ref, row }) => `${ref} ${siteName.get(row.site_id) ?? '현장 없음'} · ${catLabel[row.category] ?? '기타'} · ${row.title} — 마지막: ${lastText(row.events)}`).join('\n') || '(없음)'}

## 이번에 읽을 보고 (${d0} ~ ${d1}, ${kept.length}건${kept.length < reps.length ? ` / 전체 ${reps.length}건 중 앞쪽` : ''})
${kept.map((r) => `[${r.ref}] ${r.date} · ${r.kind === 'daily' ? '일일보고' : '주간보고'} · ${deptName.get(r.departmentId ?? '') ?? '부서'}${r.siteId ? ` · ${siteName.get(r.siteId) ?? '현장'}` : ''}\n${r.content.slice(0, 3000)}`).join('\n---\n')}`;

  const { data: aiRow } = await service.from('app_settings').select('value').eq('key', 'ai_enabled').maybeSingle();
  if ((aiRow?.value as Record<string, boolean> | null)?.master === false) return fail('관리자가 AI 기능을 꺼 두었습니다.', 403);
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return fail('AI용 API 키가 아직 설정되지 않았습니다.', 503);
  const budget = await budgetState(service);
  const inTok = user.length / 1.2 + 2500;
  const model = budget.spentUsd + costUsd('claude-sonnet-5-5', inTok, 6000) <= budget.capUsd * 0.95 ? 'claude-sonnet-5-5'
    : budget.spentUsd + costUsd('claude-haiku-5-5', inTok, 6000) <= budget.capUsd ? 'claude-haiku-5-5' : null;
  if (!model) return fail(`이번 달 AI 예산(${won(budget.capUsd, budget.krwPerUsd)})을 거의 다 써서 보고 읽기를 멈췄습니다. 예산을 늘리거나 다음 달에 다시 해 주세요.`, 402);

  let out: { items: Row[] };
  let usedModel = model;
  try {
    const client = new Anthropic({ apiKey });
    // deno-lint-ignore no-explicit-any
    const req: any = { model, max_tokens: 16000, system: ISSUES_SYSTEM, messages: [{ role: 'user', content: user }], output_config: { effort: 'low', format: { type: 'json_schema', schema: ISSUES_SCHEMA } } };
    const res = await client.messages.create(req);
    usedModel = res.model;
    await recordUsage(service, 'issues', res.model, res.usage).catch(() => undefined);
    if (res.stop_reason !== 'end_turn') return fail(`AI가 끝까지 읽지 못했습니다 (${res.stop_reason}). 다시 시도해 주세요.`);
    // deno-lint-ignore no-explicit-any
    out = JSON.parse(res.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join(''));
  } catch (e) {
    // 잠깐 막힌 것은 다음 차례(5분 뒤)에 다시 읽는다
    if (e instanceof Anthropic.RateLimitError || (e instanceof Anthropic.APIError && (e.status ?? 0) >= 500)) {
      await service.from('issue_scans').update({ step_at: null }).eq('id', run.id);
      return json({ error: 'AI가 잠시 바빠 5분 뒤에 이어서 읽습니다.' }, 429);
    }
    if (e instanceof Anthropic.APIError) return fail(billingMessage(e.message) ?? `AI 요청이 실패했습니다 (${e.status ?? '연결 오류'}).`);
    if (e instanceof SyntaxError) return fail('AI 답을 읽지 못했습니다. 다시 시도해 주세요.');
    throw e;
  }

  const repByRef = new Map(kept.map((r) => [r.ref, r]));
  const issueByRef = new Map(iss.map((x) => [x.ref, x.row]));
  const candByRef = new Map(cds.map((x) => [x.ref, x.row]));
  const usedSources = (evs: Row[]) => new Set((evs ?? []).map((e) => e.source?.id).filter(Boolean));
  let found = 0;
  for (const it of out.items ?? []) {
    const target = String(it.target ?? '').trim();
    const evs = (it.events ?? []).map((e: Row) => {
      const r = repByRef.get(String(e.ref));
      if (!r) return null;
      return {
        id: crypto.randomUUID(), date: r.date, kind: ['open', 'progress', 'resolve'].includes(e.kind) ? e.kind : 'progress',
        text: String(e.text ?? '').slice(0, 300), quote: String(e.quote ?? '').slice(0, 300),
        source: { kind: r.kind, id: r.id, date: r.date, memberId: r.memberId, siteId: r.siteId, departmentId: r.departmentId },
      };
    }).filter(Boolean) as Row[];
    if (!evs.length) continue;
    const authors = [...new Set(evs.map((e) => e.source.memberId).filter(Boolean))] as string[];
    const category = ISSUE_CATS.includes(it.category) ? it.category : 'etc';
    const siteId = siteByRef.get(String(it.site)) ?? evs.find((e) => e.source.siteId)?.source.siteId ?? null;
    const resolution = String(it.resolution ?? '').slice(0, 1000);
    const lesson = String(it.lesson ?? '').slice(0, 500);

    const existing = issueByRef.get(target);
    if (existing) {
      const have = usedSources(existing.events);
      const fresh = evs.filter((e) => !have.has(e.source.id));
      if (!fresh.length) continue;
      const { data: open } = await service.from('issue_candidates').select('id, events, member_ids').eq('status', 'pending').eq('target_issue_id', existing.id).limit(1);
      if (open?.[0]) {
        const had = usedSources(open[0].events);
        await service.from('issue_candidates').update({
          events: [...open[0].events, ...fresh.filter((e) => !had.has(e.source.id))], member_ids: [...new Set([...(open[0].member_ids ?? []), ...authors])],
          ...(resolution ? { resolution } : {}), ...(lesson ? { lesson } : {}),
        }).eq('id', open[0].id);
      } else {
        await service.from('issue_candidates').insert({
          scan_id: run.id, target_issue_id: existing.id, title: existing.title, category: existing.category, site_id: existing.site_id,
          department_id: fresh[0].source.departmentId, member_ids: authors, events: fresh, resolution, lesson,
        });
      }
      found++;
      continue;
    }
    const cand = candByRef.get(target);
    if (cand) {
      const had = usedSources(cand.events);
      const fresh = evs.filter((e) => !had.has(e.source.id));
      if (!fresh.length) continue;
      const { data: cur } = await service.from('issue_candidates').select('events, member_ids').eq('id', cand.id).maybeSingle();
      await service.from('issue_candidates').update({
        events: [...(cur?.events ?? cand.events ?? []), ...fresh].sort((a: Row, b: Row) => String(a.date).localeCompare(String(b.date))),
        member_ids: [...new Set([...(cur?.member_ids ?? []), ...authors])], ...(resolution ? { resolution } : {}), ...(lesson ? { lesson } : {}),
      }).eq('id', cand.id);
      found++;
      continue;
    }
    const title = String(it.title ?? '').trim().slice(0, 120);
    if (!title) continue;
    await service.from('issue_candidates').insert({
      scan_id: run.id, title, category, site_id: siteId, department_id: evs[0].source.departmentId, member_ids: authors,
      events: evs.sort((a, b) => String(a.date).localeCompare(String(b.date))), resolution, lesson,
    });
    found++;
  }
  return advance(found, usedModel);
}

async function issues(service: Db, body: Record<string, unknown>, authHeader: string): Promise<Response> {
  const denied = await workmapAuth(service, body, authHeader);
  if (denied) return denied;
  if (body.mode === 'issues-scan') return issuesScan(service, body);
  return issuesStep(service);
}

/* ───────────── 관리자 AI 비서 (mode 'assistant') ───────────── */
// 찐관리자(admin 계정)만. 보고·지시·일정·채팅방 등을 읽는 도구는 서버가 바로 실행하고,
// 시스템을 바꾸는 일(방 인원·새 방·일정 등록)은 '제안'으로만 돌려준다 → 관리자가 화면에서 [실행]을 눌러야 바뀐다.
// 대화 기록은 저장하지 않는다 (화면이 이전 대화를 함께 보낸다). 월 AI 예산 안에서 Sonnet, 모자라면 Haiku.

const ASSISTANT_SYSTEM = (ctx: string) => `당신은 사닥다리종합건설(교회 건축 전문 종합건설사) 업무 시스템 SD오피스(예전 이름 업무보고 시스템)의 관리자 AI 비서입니다.
관리자(시스템 운영 담당)가 시키는 정리·조회·초안 작성을 돕고, 필요하면 시스템 변경을 '제안'합니다.

## 일하는 방식
- 사실은 반드시 도구로 확인한 데이터에서만 말합니다. 데이터에 없으면 "시스템에 기록이 없습니다"라고 하고 추측하지 않습니다.
- 질문이 넓으면 기간을 합리적으로 정해 조회하고, 어떤 기간을 봤는지 답에 밝힙니다.
- 답은 한국어로, 결론 먼저, 짧게. 여러 사람·현장을 비교하면 마크다운 표(| 칸 | 칸 |)를 씁니다. 굵게는 **…**, 목록은 "- " 로 씁니다.
- 공지·안내문·보고서 초안을 부탁받으면 바로 붙여 쓸 수 있는 완성 문장으로 씁니다.
- 시스템을 바꾸는 일(채팅방 인원 넣기·빼기, 새 채팅방, 캘린더 일정 등록)은 propose_ 도구로 제안만 합니다. 실제 변경은 관리자가 화면에서 [실행]을 눌러야 일어난다고 알려 주세요. 사람·방·현장 id는 아래 목록의 id를 그대로 씁니다.
- 그 밖의 변경(계정 만들기·비밀번호·권한·삭제·보고 내용 수정·전체 공지 발송)은 할 수 없습니다. 관리자 페이지에서 어떻게 하는지 안내만 합니다.
- 개인 평가나 근태를 비난하는 표현은 쓰지 말고 사실만 정리합니다.

## 지금 시스템 정보
${ctx}`;

const A_STR = { type: 'string' };
const A_DATE = { type: 'string', description: 'YYYY-MM-DD' };
const ASSISTANT_TOOLS = [
  { name: 'daily_reports', description: '일일보고 원문 조회. 기간(최대 31일), 사람·현장으로 좁힐 수 있음. 내용은 앞부분만.',
    input_schema: { type: 'object', properties: { from: A_DATE, to: A_DATE, member_id: A_STR, site_id: A_STR }, required: ['from', 'to'] } },
  { name: 'weekly_reports', description: '주간보고 원문 조회. week_id는 보고일(월요일, 그 앞 주의 업무). 사람·현장으로 좁힐 수 있음.',
    input_schema: { type: 'object', properties: { week_id: A_DATE, member_id: A_STR, site_id: A_STR }, required: ['week_id'] } },
  { name: 'report_status', description: '일일보고 작성 현황: 그 날 써야 하는 사람 중 쓴 사람·안 쓴 사람·휴가 등 근무 상태. 주간보고 현황은 week_id를 주면 함께.',
    input_schema: { type: 'object', properties: { date: A_DATE, week_id: A_DATE }, required: ['date'] } },
  { name: 'search_reports', description: '일일·주간보고에서 낱말 검색 (최근 순 40건).',
    input_schema: { type: 'object', properties: { keyword: A_STR, from: A_DATE }, required: ['keyword'] } },
  { name: 'directives', description: '대표님 지시사항과 처리 상태(대기·진행 중·완료). from_week 이후 보고일 기준.',
    input_schema: { type: 'object', properties: { from_week: A_DATE, status: { type: 'string', enum: ['open', 'doing', 'done', 'all'] } }, required: ['from_week'] } },
  { name: 'calendar', description: '공유 캘린더 일정과 직원 근무 상태(연차·출장 등).',
    input_schema: { type: 'object', properties: { from: A_DATE, to: A_DATE }, required: ['from', 'to'] } },
  { name: 'issues', description: '이슈 기록장(관리자가 확인한 현장 문제·해결 사례).',
    input_schema: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'done', 'all'] } }, required: [] } },
  { name: 'cafe_reservations', description: '레이어스 창가석 예약 명단.',
    input_schema: { type: 'object', properties: { from: A_DATE, to: A_DATE }, required: ['from', 'to'] } },
  { name: 'propose_room_members', description: '채팅방 인원 넣기·빼기를 제안 (관리자가 [실행]해야 바뀜).',
    input_schema: { type: 'object', properties: { room_id: A_STR, add_member_ids: { type: 'array', items: A_STR }, remove_member_ids: { type: 'array', items: A_STR }, reason: A_STR }, required: ['room_id', 'reason'] } },
  { name: 'propose_create_room', description: '새 채팅방 만들기를 제안. 현장방이면 site_id.',
    input_schema: { type: 'object', properties: { name: A_STR, site_id: A_STR, member_ids: { type: 'array', items: A_STR }, reason: A_STR }, required: ['name', 'member_ids', 'reason'] } },
  { name: 'propose_calendar_event', description: '공유 캘린더(전체 공개) 일정 등록을 제안.',
    input_schema: { type: 'object', properties: { title: A_STR, start_date: A_DATE, end_date: A_DATE, time: { type: 'string', description: 'HH:MM 또는 빈 문자열' }, site_id: A_STR, memo: A_STR }, required: ['title', 'start_date'] } },
];

async function assistant(service: Db, body: Record<string, unknown>, authHeader: string): Promise<Response> {
  const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: auth } = await caller.auth.getUser();
  if (!auth.user) return json({ error: '로그인이 필요합니다.' }, 401);
  const { data: me } = await service.from('members').select('username, is_admin, active').eq('id', auth.user.id).maybeSingle();
  if (!me?.active || !me.is_admin || me.username !== 'admin') return json({ error: 'AI 비서는 관리자(admin) 계정만 쓸 수 있습니다.' }, 403);
  const { data: aiRow } = await service.from('app_settings').select('value').eq('key', 'ai_enabled').maybeSingle();
  if ((aiRow?.value as Record<string, boolean> | null)?.master === false) return json({ error: '관리자가 AI 기능을 꺼 두었습니다.' }, 403);
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ error: 'AI용 API 키가 아직 설정되지 않았습니다.' }, 503);

  // 이전 대화 (글만, 최근 12개, 각 6천 자까지)
  const history = (Array.isArray(body.messages) ? body.messages : []).slice(-12)
    .map((m: Row) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.text ?? '').slice(0, 6000) }))
    .filter((m: Row) => m.content.trim());
  if (!history.length || history[history.length - 1].role !== 'user') return json({ error: '물어볼 내용을 써 주세요.' }, 400);
  while (history.length && history[0].role !== 'user') history.shift();

  // 조직 정보 (사람·부서·현장·채팅방)
  const [{ data: members }, { data: depts }, { data: sites }, { data: rooms }, { data: rm }] = await Promise.all([
    service.from('members').select('id, name, title, department_id, affiliation, home_site_id, active, is_ceo, is_admin, is_executive, daily_enabled, weekly_enabled').order('name'),
    service.from('departments').select('id, name, active').order('sort'),
    service.from('sites').select('id, name, stage, archived').order('sort'),
    service.from('chat_rooms').select('id, name, kind, site_id').neq('kind', 'dm'),
    service.from('chat_room_members').select('room_id, member_id'),
  ]);
  const M = (members ?? []) as Row[];
  const nameOf = new Map(M.map((m) => [m.id, `${m.name} ${m.title}`.trim()]));
  const deptName = new Map(((depts ?? []) as Row[]).map((d) => [d.id, d.name]));
  const siteName = new Map(((sites ?? []) as Row[]).map((s) => [s.id, s.name]));
  const roomIds = new Set(((rooms ?? []) as Row[]).map((r) => r.id));
  const roomMembers = new Map<string, string[]>();
  ((rm ?? []) as Row[]).filter((x) => roomIds.has(x.room_id)).forEach((x) => roomMembers.set(x.room_id, [...(roomMembers.get(x.room_id) ?? []), x.member_id]));
  const today = todayKst();
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const week = addDays(today, (8 - (dow === 0 ? 7 : dow)) % 7);
  const ctx = [
    `- 오늘: ${today} (${'일월화수목금토'[dow]}요일), 이번 주간보고 주차(보고일): ${week}`,
    `- 부서: ${((depts ?? []) as Row[]).filter((d) => d.active).map((d) => `${d.name}(id ${d.id})`).join(', ')}`,
    `- 현장: ${((sites ?? []) as Row[]).map((s) => `${s.name}(id ${s.id}${s.archived ? ', 끝남' : ''})`).join(', ')}`,
    `- 직원 (id · 이름 직함 · 부서 · 소속 · 비고):`,
    ...M.map((m) => `  ${m.id} · ${m.name} ${m.title} · ${deptName.get(m.department_id) ?? (m.is_ceo ? '대표' : m.is_executive ? '임원' : '-')} · ${m.affiliation === 'site' ? `현장(${siteName.get(m.home_site_id) ?? '미지정'})` : '본사'}${m.active ? '' : ' · 퇴사/중지'}${m.is_admin ? ' · 관리자' : ''}${m.daily_enabled === false ? ' · 일일보고 제외' : ''}`),
    `- 채팅방 (id · 이름 · 종류 · 인원):`,
    ...((rooms ?? []) as Row[]).map((r) => `  ${r.id} · ${r.name} · ${r.kind === 'site' ? `현장방(${siteName.get(r.site_id) ?? ''})` : r.kind} · ${(roomMembers.get(r.id) ?? []).map((id) => nameOf.get(id) ?? '').filter(Boolean).join(', ')}`),
  ].join('\n');

  const clip = (t: unknown, n = 600) => { const s = plainText(String(t ?? '')); return s.length > n ? `${s.slice(0, n)}…` : s; };
  const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  const actions: Row[] = [];
  const runTool = async (name: string, i: Row): Promise<string> => {
    if (name === 'daily_reports') {
      const from = String(i.from); let to = String(i.to);
      if (days(from, to) > 31) to = addDays(from, 31);
      let q = service.from('daily_reports').select('date, author_id, site_id, content').gte('date', from).lte('date', to).neq('content', '').order('date').limit(200);
      if (i.member_id) q = q.eq('author_id', String(i.member_id));
      if (i.site_id) q = q.eq('site_id', String(i.site_id));
      const { data } = await q;
      return (data ?? []).map((r: Row) => `[${r.date} ${nameOf.get(r.author_id) ?? ''}${r.site_id ? ` · ${siteName.get(r.site_id) ?? ''}` : ''}] ${clip(r.content)}`).join('\n') || '기록 없음';
    }
    if (name === 'weekly_reports') {
      let q = service.from('entries').select('kind, author_id, writers, department_id, site_id, content').eq('week_id', String(i.week_id)).neq('content', '').limit(150);
      if (i.site_id) q = q.eq('site_id', String(i.site_id));
      const { data } = await q;
      return ((data ?? []) as Row[]).filter((e) => !i.member_id || e.author_id === i.member_id || (e.writers ?? []).includes(i.member_id))
        .map((e) => `[${e.kind === 'site' ? `현장 ${siteName.get(e.site_id) ?? ''}` : `${nameOf.get(e.author_id) ?? ''} · ${deptName.get(e.department_id) ?? ''}`}] ${clip(e.content, 900)}`).join('\n') || '기록 없음';
    }
    if (name === 'report_status') {
      const date = String(i.date);
      const [{ data: d }, { data: st }] = await Promise.all([
        service.from('daily_reports').select('author_id').eq('date', date).neq('content', ''),
        service.from('day_status').select('member_id, kind, memo').lte('start_date', date).gte('end_date', date),
      ]);
      const wrote = new Set((d ?? []).map((r: Row) => r.author_id));
      const off = new Map((st ?? []).map((r: Row) => [r.member_id, r.kind]));
      const expect = M.filter((m) => m.active && m.department_id && !m.is_ceo && !m.is_executive && m.daily_enabled !== false);
      const line = (xs: Row[]) => xs.map((m) => nameOf.get(m.id)).join(', ') || '없음';
      let out = `${date} 일일보고 — 작성 ${expect.filter((m) => wrote.has(m.id)).length}/${expect.length}명\n쓴 사람: ${line(expect.filter((m) => wrote.has(m.id)))}\n안 쓴 사람: ${line(expect.filter((m) => !wrote.has(m.id) && !off.has(m.id)))}\n근무 상태(휴가·출장 등): ${[...off.entries()].map(([id, k]) => `${nameOf.get(id) ?? ''}(${k})`).join(', ') || '없음'}`;
      if (i.week_id) {
        const { data: e } = await service.from('entries').select('kind, author_id, writers').eq('week_id', String(i.week_id)).neq('content', '');
        const w = new Set(((e ?? []) as Row[]).flatMap((x) => (x.kind === 'dept' ? [x.author_id] : x.writers ?? [])));
        const we = M.filter((m) => m.active && m.department_id && !m.is_ceo && !m.is_executive && m.weekly_enabled !== false && m.affiliation !== 'site');
        out += `\n${i.week_id} 주간보고 — 작성 ${we.filter((m) => w.has(m.id)).length}/${we.length}명, 안 쓴 사람: ${line(we.filter((m) => !w.has(m.id)))}`;
      }
      return out;
    }
    if (name === 'search_reports') {
      const kw = String(i.keyword ?? '').replace(/[%_,()]/g, ' ').trim().slice(0, 40);
      if (!kw) return '검색어가 없습니다.';
      const from = String(i.from ?? addDays(today, -180));
      const [{ data: d }, { data: e }] = await Promise.all([
        service.from('daily_reports').select('date, author_id, site_id, content').gte('date', from).ilike('content', `%${kw}%`).order('date', { ascending: false }).limit(30),
        service.from('entries').select('week_id, kind, author_id, site_id, content').gte('week_id', from).ilike('content', `%${kw}%`).order('week_id', { ascending: false }).limit(15),
      ]);
      return [
        ...(d ?? []).map((r: Row) => `[일일 ${r.date} ${nameOf.get(r.author_id) ?? ''}${r.site_id ? ` · ${siteName.get(r.site_id) ?? ''}` : ''}] ${clip(r.content, 400)}`),
        ...(e ?? []).map((r: Row) => `[주간 ${r.week_id} ${r.kind === 'site' ? siteName.get(r.site_id) ?? '' : nameOf.get(r.author_id) ?? ''}] ${clip(r.content, 400)}`),
      ].join('\n') || '찾은 보고 없음';
    }
    if (name === 'directives') {
      let q = service.from('directives').select('week_id, target_kind, site_id, member_id, content, status, status_at').gte('week_id', String(i.from_week)).neq('content', '').order('week_id').limit(120);
      if (i.status && i.status !== 'all') q = q.eq('status', String(i.status));
      const { data } = await q;
      const label: Record<string, string> = { open: '대기', doing: '진행 중', done: '완료' };
      return (data ?? []).map((r: Row) => `[${r.week_id} · ${r.site_id ? siteName.get(r.site_id) ?? '현장' : nameOf.get(r.member_id) ?? '전체'} · ${label[r.status] ?? r.status}] ${clip(r.content, 400)}`).join('\n') || '지시사항 없음';
    }
    if (name === 'calendar') {
      const [{ data: ev }, { data: st }] = await Promise.all([
        service.from('calendar_events').select('title, start_date, end_date, time, site_id, memo').lte('start_date', String(i.to)).gte('end_date', String(i.from)).order('start_date').limit(150),
        service.from('day_status').select('member_id, start_date, end_date, kind, memo').lte('start_date', String(i.to)).gte('end_date', String(i.from)).order('start_date').limit(150),
      ]);
      return [
        '일정:', ...(ev ?? []).map((e: Row) => `- ${e.start_date}${e.end_date !== e.start_date ? `~${e.end_date}` : ''} ${e.time ?? ''} ${e.title}${e.site_id ? ` (${siteName.get(e.site_id) ?? ''})` : ''}${e.memo ? ` — ${clip(e.memo, 100)}` : ''}`),
        '근무 상태:', ...(st ?? []).map((s: Row) => `- ${s.start_date}${s.end_date !== s.start_date ? `~${s.end_date}` : ''} ${nameOf.get(s.member_id) ?? ''} ${s.kind}`),
      ].join('\n');
    }
    if (name === 'issues') {
      let q = service.from('issues').select('title, category, site_id, status, opened_on, closed_on, resolution').order('opened_on', { ascending: false }).limit(80);
      if (i.status && i.status !== 'all') q = q.eq('status', String(i.status));
      const { data } = await q;
      return (data ?? []).map((r: Row) => `[${r.status === 'open' ? '진행 중' : '해결'} · ${siteName.get(r.site_id) ?? '현장 없음'} · ${r.category}] ${r.title} (${r.opened_on}${r.closed_on ? `~${r.closed_on}` : ''})${r.resolution ? ` 해결: ${clip(r.resolution, 200)}` : ''}`).join('\n') || '기록된 이슈 없음';
    }
    if (name === 'cafe_reservations') {
      const { data } = await service.from('cafe_reservations').select('date, start_time, minutes, member_id, party, status, blocked, memo').gte('date', String(i.from)).lte('date', String(i.to)).neq('status', 'cancelled').order('date').order('start_time');
      return (data ?? []).map((r: Row) => `- ${r.date} ${String(r.start_time).slice(0, 5)} ${r.minutes}분 · ${r.blocked ? '매장 사용' : `${nameOf.get(r.member_id) ?? ''} ${r.party}명`} · ${r.status === 'confirmed' ? '확정' : '확인 대기'}${r.memo ? ` · ${clip(r.memo, 60)}` : ''}`).join('\n') || '예약 없음';
    }
    if (name.startsWith('propose_')) {
      const id = crypto.randomUUID();
      const known = (xs: unknown) => (Array.isArray(xs) ? xs.map(String).filter((x) => nameOf.has(x)) : []);
      if (name === 'propose_room_members') {
        if (!roomIds.has(String(i.room_id))) return '없는 채팅방 id입니다. 목록의 id를 쓰세요.';
        const add = known(i.add_member_ids); const remove = known(i.remove_member_ids);
        if (!add.length && !remove.length) return '넣거나 뺄 사람이 없습니다.';
        const room = ((rooms ?? []) as Row[]).find((r) => r.id === i.room_id)!;
        actions.push({ id, type: 'room_members', roomId: room.id, add, remove,
          summary: `'${room.name}' 방에${add.length ? ` ${add.map((x) => nameOf.get(x)).join(', ')} 넣기` : ''}${remove.length ? ` ${remove.map((x) => nameOf.get(x)).join(', ')} 빼기` : ''}`, reason: String(i.reason ?? '') });
      } else if (name === 'propose_create_room') {
        const site = i.site_id && siteName.has(String(i.site_id)) ? String(i.site_id) : null;
        const ms = known(i.member_ids);
        actions.push({ id, type: 'create_room', name: String(i.name ?? '').slice(0, 40), siteId: site, memberIds: ms,
          summary: `새 ${site ? '현장방' : '채팅방'} '${String(i.name ?? '')}' 만들기 · ${ms.length}명`, reason: String(i.reason ?? '') });
      } else if (name === 'propose_calendar_event') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(i.start_date))) return '날짜 형식이 맞지 않습니다.';
        const end = /^\d{4}-\d{2}-\d{2}$/.test(String(i.end_date ?? '')) ? String(i.end_date) : String(i.start_date);
        const time = /^\d{2}:\d{2}$/.test(String(i.time ?? '')) ? String(i.time) : '';
        const site = i.site_id && siteName.has(String(i.site_id)) ? String(i.site_id) : null;
        actions.push({ id, type: 'calendar_event', title: String(i.title ?? '').slice(0, 80), startDate: String(i.start_date), endDate: end, time, siteId: site, memo: String(i.memo ?? '').slice(0, 300),
          summary: `캘린더에 '${String(i.title ?? '')}' 등록 · ${i.start_date}${end !== i.start_date ? `~${end}` : ''}${time ? ` ${time}` : ''}`, reason: '' });
      } else return '알 수 없는 제안입니다.';
      return '제안을 화면에 올렸습니다. 관리자가 [실행]을 눌러야 실제로 바뀝니다.';
    }
    return '알 수 없는 도구입니다.';
  };

  const budget = await budgetState(service);
  const system = ASSISTANT_SYSTEM(ctx);
  const model = budget.spentUsd + costUsd('claude-sonnet-5-5', system.length / 1.2 + 20000, 4000) <= budget.capUsd * 0.95 ? 'claude-sonnet-5-5'
    : budget.spentUsd + costUsd('claude-haiku-5-5', system.length / 1.2 + 20000, 4000) <= budget.capUsd ? 'claude-haiku-5-5' : null;
  if (!model) return json({ error: `이번 달 AI 예산(${won(budget.capUsd, budget.krwPerUsd)})을 거의 다 써서 AI 비서를 쉬고 있습니다. 다음 달 1일에 다시 쓸 수 있습니다.` }, 402);

  const client = new Anthropic({ apiKey });
  // deno-lint-ignore no-explicit-any
  const msgs: any[] = history;
  let usedModel = model;
  try {
    for (let turn = 0; turn < 8; turn++) {
      // deno-lint-ignore no-explicit-any
      const req: any = { model, max_tokens: 8000, system, tools: ASSISTANT_TOOLS, messages: msgs, output_config: { effort: 'low' } };
      const res = model === 'claude-haiku-5-5'
        ? await client.messages.create(req)
        : await client.beta.messages.create({ ...req, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
      usedModel = res.model;
      await recordUsage(service, 'assistant', res.model, res.usage).catch(() => undefined);
      if (res.stop_reason === 'refusal') return json({ error: 'AI가 이 요청에 답하지 않았습니다. 다르게 물어봐 주세요.' }, 422);
      // deno-lint-ignore no-explicit-any
      const uses = res.content.filter((b: any) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) {
        // deno-lint-ignore no-explicit-any
        const text = res.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').trim();
        return json({ reply: text || (actions.length ? '아래 제안을 확인하고 [실행]을 눌러 주세요.' : '답을 만들지 못했습니다. 다시 물어봐 주세요.'), actions, model: usedModel,
          ...(res.stop_reason === 'max_tokens' ? { note: '답이 길어 끝부분이 잘렸을 수 있습니다.' } : {}) });
      }
      msgs.push({ role: 'assistant', content: res.content });
      const results = [];
      // deno-lint-ignore no-explicit-any
      for (const u of uses as any[]) {
        let out: string;
        try { out = await runTool(u.name, (u.input ?? {}) as Row); } catch (e) { out = `조회 실패: ${e instanceof Error ? e.message : '알 수 없는 오류'}`; }
        results.push({ type: 'tool_result', tool_use_id: u.id, content: out.slice(0, 60000) });
      }
      msgs.push({ role: 'user', content: results });
    }
    return json({ reply: '여러 번 찾아봤지만 답을 정리하지 못했습니다. 질문을 좁혀 다시 물어봐 주세요.', actions, model: usedModel });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'AI 사용량이 많아 잠시 후 다시 시도해 주세요.' }, 429);
    if (e instanceof Anthropic.APIError) return json({ error: billingMessage(e.message) ?? `AI 요청이 실패했습니다 (${e.status ?? '연결 오류'}).` }, 502);
    throw e;
  }
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** 브이월드 키 (앞뒤 공백·따옴표 제거) */
const vworldKey = () => (Deno.env.get('VWORLD_API_KEY') ?? '').trim().replace(/^["']|["']$/g, '').trim();
let vworldDomainCache: string | null = null;
/** 키를 발급받을 때 적은 서비스 URL과 같아야 한다: https 포함/미포함 중 통하는 것을 찾아 기억한다 */
async function vworldDomain(key: string): Promise<string> {
  if (vworldDomainCache) return vworldDomainCache;
  const base = (Deno.env.get('VWORLD_DOMAIN') ?? 'photolee0220-cpu.github.io').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const cands = [`https://${base}`, base, `http://${base}`, `https://${base}/photolee`, `https://${base}/photolee/`];
  for (const domain of cands) {
    try {
      const u = new URL('https://api.vworld.kr/req/search');
      Object.entries({ service: 'search', request: 'search', version: '2.0', size: '1', page: '1', query: '세종대로 110', type: 'address', category: 'road', format: 'json', errorformat: 'json', key, domain }).forEach(([k, v]) => u.searchParams.set(k, v));
      const r = await (await fetch(u.toString(), { signal: AbortSignal.timeout(8000) })).json();
      if (r?.response?.status === 'OK' || r?.response?.status === 'NOT_FOUND') { vworldDomainCache = domain; return domain; }
    } catch { /* 다음 후보 */ }
  }
  return `https://${base}`;
}

/* ───────────── 사업성 검토: 주소 → 토지 정보 (브이월드 공공데이터) ───────────── */
// 볼 수 있는 사람(대표님·관리자·지정한 사람)만. 키는 서버 비밀값 VWORLD_API_KEY (브이월드 오픈API 인증키)
async function land(body: Record<string, unknown>, authHeader: string): Promise<Response> {
  const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: auth } = await caller.auth.getUser();
  if (!auth.user) return json({ error: '로그인이 필요합니다.' }, 401);
  const { data: allowed } = await caller.rpc('can_feasibility');
  if (allowed !== true) return json({ error: '사업성 검토는 지정된 사람만 쓸 수 있습니다.' }, 403);
  const key = vworldKey();
  if (!key) return json({ error: '토지 정보 조회 키(브이월드)가 아직 설정되지 않았습니다. 관리자에게 알려 주세요.' }, 503);
  const domain = await vworldDomain(key);
  const query = String(body.query ?? '').trim().slice(0, 120);
  if (query.length < 4) return json({ error: '주소를 입력해 주세요. (예: ○○구 ○○동 123-4)' }, 400);

  const get = async (url: string) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) throw new Error(`공공데이터 응답 오류 (${res.status})`);
    return await res.json() as Record<string, any>;
  };
  try {
    // 1) 주소 → 필지 고유번호(PNU): 검색 API(지번 → 도로명), 안 되면 주소 → 좌표 → 연속지적도에서 그 자리 필지
    let item: Record<string, any> | null = null;
    const why: string[] = [];
    for (const category of ['parcel', 'road']) {
      const u = new URL('https://api.vworld.kr/req/search');
      Object.entries({ service: 'search', request: 'search', version: '2.0', crs: 'EPSG:4326', size: '10', page: '1', query, type: 'address', category, format: 'json', errorformat: 'json', key, domain }).forEach(([k, v]) => u.searchParams.set(k, v));
      const r = await get(u.toString());
      const items = (r?.response?.result?.items ?? []) as Record<string, any>[];
      const addrOf = (x: Record<string, any>) => String((category === 'parcel' ? x.address?.parcel : x.address?.road) ?? x.address?.parcel ?? '');
      // 넣은 주소의 끝(지번·건물번호)과 똑같이 끝나는 것만 '정확히 맞음' (31을 넣었는데 31-1이 먼저 나오는 경우 방지)
      const tail = query.trim().split(/\s+/).slice(-1)[0];
      const exactItems = items.filter((x) => addrOf(x).trim().endsWith(` ${tail}`) || addrOf(x).trim() === query.trim());
      const pool = exactItems.length ? exactItems : items;
      const addrs = [...new Set(pool.map(addrOf).filter(Boolean))];
      // 똑같은 주소가 여러 지역에 있을 때만 (시·구를 안 넣었을 때) 사람이 고르게 한다
      if (exactItems.length > 1 && addrs.length > 1 && !body.exact) return json({ error: '같은 주소가 여러 곳에 있습니다. 아래에서 골라 주세요.', candidates: addrs.slice(0, 8) }, 409);
      if (!exactItems.length && addrs.length > 1 && !body.exact) return json({ error: '정확히 같은 주소가 없습니다. 비슷한 주소 중에서 골라 주세요.', candidates: addrs.slice(0, 8) }, 409);
      const first = pool[0];
      if (first) { item = first; break; }
      why.push(`검색(${category}): ${r?.response?.status ?? '?'} ${r?.response?.error?.text ?? r?.response?.error?.code ?? ''}`.trim());
    }
    let pnu = String(item?.id ?? '');
    let address = String(item?.address?.parcel ?? item?.address?.road ?? query);
    let point = item?.point ? { x: Number(item.point.x), y: Number(item.point.y) } : null;
    if (!/^\d{19}$/.test(pnu)) {
      for (const type of ['parcel', 'road']) {
        if (point) break;
        const g = new URL('https://api.vworld.kr/req/address');
        Object.entries({ service: 'address', request: 'getcoord', version: '2.0', crs: 'epsg:4326', address: query, refine: 'true', simple: 'false', format: 'json', type, key, domain }).forEach(([k, v]) => g.searchParams.set(k, v));
        const r = await get(g.toString());
        const pt = r?.response?.result?.point;
        if (pt) { point = { x: Number(pt.x), y: Number(pt.y) }; address = String(r?.response?.refined?.text ?? address); }
        else why.push(`좌표(${type}): ${r?.response?.status ?? '?'} ${r?.response?.error?.text ?? ''}`.trim());
      }
      if (point) {
        const d = new URL('https://api.vworld.kr/req/data');
        Object.entries({ service: 'data', request: 'GetFeature', data: 'LP_PA_CBND_BUBUN', key, domain, format: 'json', crs: 'EPSG:4326', size: '1', page: '1', geometry: 'false', attribute: 'true', geomFilter: `POINT(${point.x} ${point.y})` }).forEach(([k, v]) => d.searchParams.set(k, v));
        const r = await get(d.toString());
        const props = r?.response?.result?.featureCollection?.features?.[0]?.properties;
        if (props?.pnu) { pnu = String(props.pnu); if (props.addr) address = String(props.addr); }
        else why.push(`지적도: ${r?.response?.status ?? '?'} ${r?.response?.error?.text ?? ''}`.trim());
      }
    }
    if (!/^\d{19}$/.test(pnu) && !why.some((w) => /인증키/.test(w))) {
      const m = query.match(/(\S+?(?:동|리|가|읍|면))\s*((?:산\s*)?\d+(?:-\d+)?)?\s*$/);
      if (m) {
        const u = new URL('https://api.vworld.kr/req/search');
        Object.entries({ service: 'search', request: 'search', version: '2.0', size: '10', page: '1', query: m[1], type: 'district', category: 'L4', format: 'json', errorformat: 'json', key, domain }).forEach(([k, v]) => u.searchParams.set(k, v));
        const r = await get(u.toString()).catch(() => null);
        let names = [...new Set(((r?.response?.result?.items ?? []) as Record<string, any>[]).map((x) => String(x.title ?? '').trim()).filter(Boolean))];
        // '와동동'처럼 '동'이 두 번 들어간 경우: 끝의 '동'을 빼고 한 번 더 (와동)
        if (!names.length && /동동$/.test(m[1])) {
          u.searchParams.set('query', m[1].slice(0, -1));
          const r2 = await get(u.toString()).catch(() => null);
          names = [...new Set(((r2?.response?.result?.items ?? []) as Record<string, any>[]).map((x) => String(x.title ?? '').trim()).filter(Boolean))];
        }
        if (names.length) return json({ error: `'${m[1]}'만으로는 어느 지역인지 알 수 없습니다. 아래에서 골라 주세요.`, candidates: names.slice(0, 8).map((n) => (m[2] ? `${n} ${m[2]}` : n)) }, 409);
      }
    }
    if (!/^\d{19}$/.test(pnu)) return json({ error: `주소를 찾지 못했습니다. 지번(○○동 123-4)이나 도로명으로 다시 입력해 주세요. [${why.join(' / ').slice(0, 300)}${why.some((w) => /인증키/.test(w)) ? ` · 키 ${key.length}자${/^[0-9A-F-]+$/i.test(key) ? '' : '(영문·숫자 외 글자 있음)'}` : ''}]` }, 404);
    if (!item) item = { address: { parcel: address }, point: point ?? undefined };

    // 2) 토지특성: 면적·지목·용도지역·공시지가 (가장 최근 연도)
    const cu = new URL('https://api.vworld.kr/ned/data/getLandCharacteristics');
    Object.entries({ key, domain, pnu, format: 'json', numOfRows: '20', pageNo: '1' }).forEach(([k, v]) => cu.searchParams.set(k, v));
    const ch = await get(cu.toString());
    const rows = (ch?.landCharacteristicss?.field ?? []) as Record<string, any>[];
    const latest = rows.sort((a, b) => String(b.stdrYear ?? '').localeCompare(String(a.stdrYear ?? '')))[0] ?? {};

    // 3) 토지이용계획: 지구단위계획구역·정비구역 등
    const lu = new URL('https://api.vworld.kr/ned/data/getLandUseAttr');
    Object.entries({ key, domain, pnu, format: 'json', numOfRows: '100', pageNo: '1' }).forEach(([k, v]) => lu.searchParams.set(k, v));
    const uses = await get(lu.toString()).catch(() => null);
    const plans = [...new Set(((uses?.landUses?.field ?? []) as Record<string, any>[]).map((f) => String(f.prposAreaDstrcCodeNm ?? '').trim()).filter(Boolean))];

    // 토지특성의 용도지역 칸이 비어 오는 곳이 있다 (신설 구 등) → 토지이용계획 목록에서 '○○지역'을 쓴다
    const ZONE_RE = /(전용주거|일반주거|준주거|중심상업|일반상업|근린상업|유통상업|전용공업|일반공업|준공업|보전녹지|생산녹지|자연녹지|보전관리|생산관리|계획관리|농림|자연환경보전)지역/;
    const zoning = String(latest.prposArea1Nm || latest.prposArea1 || plans.find((p) => ZONE_RE.test(p))?.match(new RegExp(`제?[1-3]?종?${ZONE_RE.source}`))?.[0] || '');
    const parcelAddr = String(item.address?.parcel ?? address);
    const dongM = parcelAddr.match(/(\S+(?:동|가|리|읍|면))(?:\d+가)?\s+(?:산\s*)?\d/);
    const dong = dongM ? dongM[1] : '';
    const lng = Number(item.point?.x), lat = Number(item.point?.y);
    // 4) 땅 모양 (연속지적도): 남북 깊이·동서 폭 (일조 사선 계산용)과 경계선 (지도용). 참고용 도면이라 측량값은 아님
    let outline: [number, number][] | null = null;
    let dims: { widthEW: number; depthNS: number; areaM2: number } | null = null;
    try {
      const g = new URL('https://api.vworld.kr/req/data');
      Object.entries({ service: 'data', request: 'GetFeature', data: 'LP_PA_CBND_BUBUN', key, domain, format: 'json', crs: 'EPSG:4326', size: '1', page: '1', geometry: 'true', attribute: 'false', attrFilter: `pnu:=:${pnu}` }).forEach(([k, v]) => g.searchParams.set(k, v));
      const gj = await get(g.toString());
      const geom = gj?.response?.result?.featureCollection?.features?.[0]?.geometry;
      const ring: number[][] | undefined = geom?.type === 'MultiPolygon' ? geom.coordinates?.[0]?.[0] : geom?.type === 'Polygon' ? geom.coordinates?.[0] : undefined;
      if (ring && ring.length >= 4) {
        const lat0 = ring.reduce((a, p) => a + p[1], 0) / ring.length;
        const lng0 = ring.reduce((a, p) => a + p[0], 0) / ring.length;
        const xy = ring.map(([x, y]) => [(x - lng0) * 111_320 * Math.cos(lat0 * Math.PI / 180), (y - lat0) * 110_540]);
        let area = 0;
        for (let i = 0; i < xy.length - 1; i++) area += xy[i][0] * xy[i + 1][1] - xy[i + 1][0] * xy[i][1];
        area = Math.abs(area) / 2;
        const ys = xy.map((p) => p[1]);
        const depth = Math.max(...ys) - Math.min(...ys);
        if (depth > 1 && area > 1) dims = { depthNS: Math.round(depth * 10) / 10, widthEW: Math.round((area / depth) * 10) / 10, areaM2: Math.round(area) };
        const step = Math.max(1, Math.ceil(ring.length / 200));
        outline = ring.filter((_, i) => i % step === 0).map(([x, y]) => [Math.round(y * 1e7) / 1e7, Math.round(x * 1e7) / 1e7]);
      }
    } catch { /* 모양 없이 */ }
    return json({ land: {
      outline, dims,
      address, pnu, jimok: String(latest.lndcgrCodeNm ?? ''), zoning,
      lawdCd: pnu.slice(0, 5), dong, addrPrefix: dong ? parcelAddr.slice(0, parcelAddr.indexOf(dong) + dong.length) : null,
      lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null,
      landM2: Number(latest.lndpclAr ?? 0) || 0,
      officialPrice: latest.pblntfPclnd != null ? Number(latest.pblntfPclnd) : null,
      priceYear: latest.stdrYear != null ? String(latest.stdrYear) : null,
      roadSide: latest.roadSideCodeNm || null, shape: latest.tpgrphFrmCodeNm || null,
      plans: plans.filter((p) => p !== zoning).slice(0, 20), source: 'public', fetchedAt: new Date().toISOString(),
    } });
  } catch (e) {
    return json({ error: `토지 정보를 가져오지 못했습니다. 잠시 뒤 다시 해 주세요. (${e instanceof Error ? e.message : '알 수 없는 오류'})` }, 502);
  }
}

/* ───────────── 사업성 검토 3단계: 국토부 실거래가 · 건축물대장 (공공데이터포털) ───────────── */
// 키: DATA_GO_KR_KEY (공공데이터포털 일반 인증키, Decoding 키). 실거래가 원자료는 만원 단위
// 한 번 받은 '시군구 × 종류 × 달' 자료는 market_trades에 보관한다 (지난 달은 다시 안 받고, 최근 석 달은 7일마다 새로)

type TradeKind = 'land' | 'officetel' | 'rowhouse' | 'commercial' | 'apt' | 'presale' | 'house';
const RTMS: Record<TradeKind, string> = {
  land: 'RTMSDataSvcLandTrade/getRTMSDataSvcLandTrade',
  officetel: 'RTMSDataSvcOffiTrade/getRTMSDataSvcOffiTrade',
  // 연립다세대만 서비스 주소 끝에 2가 붙는다 (공공데이터포털 15126467 명세)
  rowhouse: 'RTMSDataSvcRHTrade2/getRTMSDataSvcRHTrade2',
  commercial: 'RTMSDataSvcNrgTrade/getRTMSDataSvcNrgTrade',
  apt: 'RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade',
  presale: 'RTMSDataSvcSilvTrade/getRTMSDataSvcSilvTrade',
  // 단독·다가구: 땅이 건물과 함께 팔린 거래 (토지만의 거래가 적은 도심에서 대지 평당가 참고용)
  house: 'RTMSDataSvcSHTrade/getRTMSDataSvcSHTrade',
};
/** 사업지 주변 거래로 보는 종류 */
const KINDS = Object.keys(RTMS) as TradeKind[];
/** 지역별 시장 동향(매일 모으기)에 쓰는 종류: 아파트·분양권은 양이 많아 빼고 사업지 주변 조회에서만 본다 */
const MARKET_KINDS: TradeKind[] = ['land', 'officetel', 'rowhouse', 'commercial'];
/** 시장 동향에서 모으는 지역 (화면의 REGIONS와 같은 목록) */
const MARKET_REGIONS = ['11110', '11140', '11170', '11200', '11215', '11230', '11260', '11290', '11305', '11320', '11350', '11380', '11410', '11440', '11470', '11500', '11530', '11545', '11560', '11590', '11620', '11650', '11680', '11710', '11740',
  '41111', '41113', '41115', '41117', '41131', '41133', '41135', '41150', '41171', '41173', '41210', '41220', '41271', '41273', '41281', '41285', '41287', '41290', '41310', '41360', '41370', '41390', '41410', '41430', '41450', '41461', '41463', '41465', '41480', '41500', '41570', '41610'];

const dataKey = () => { const k = (Deno.env.get('DATA_GO_KR_KEY') ?? '').trim().replace(/^["']|["']$/g, '').trim(); try { return k.includes('%') ? decodeURIComponent(k) : k; } catch { return k; } };
const kstYm = (offset = 0) => { const d = new Date(Date.now() + 9 * 3600_000); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - offset); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const xmlItems = (xml: string) => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((x) => [x[1], x[2].trim()])) as Record<string, string>);
const num = (v: unknown) => { const n = Number(String(v ?? '').replace(/,/g, '').trim()); return Number.isFinite(n) ? n : 0; };

/** 한 달 치 원자료 → 정리한 거래 목록 (해제된 거래는 뺀다) */
async function rtmsMonth(kind: TradeKind, lawdCd: string, ym: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let page = 1; page <= 10; page++) {
    const u = new URL(`https://apis.data.go.kr/1613000/${RTMS[kind]}`);
    Object.entries({ serviceKey: dataKey(), LAWD_CD: lawdCd, DEAL_YMD: ym.replace('-', ''), pageNo: String(page), numOfRows: '1000' }).forEach(([k, v]) => u.searchParams.set(k, v));
    const res = await fetch(u.toString(), { signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    const code = text.match(/<resultCode>([^<]*)<\/resultCode>/)?.[1] ?? '';
    if (!res.ok || (code && !/^0+$/.test(code))) {
      const msg = text.match(/<resultMsg>([^<]*)<\/resultMsg>/)?.[1] ?? text.match(/<returnAuthMsg>([^<]*)<\/returnAuthMsg>/)?.[1] ?? `HTTP ${res.status}`;
      throw new Error(`실거래가 조회 오류: ${msg}`);
    }
    const items = xmlItems(text);
    for (const it of items) {
      if ((it.cdealType ?? '').trim() === 'O') continue; // 해제된 거래
      // 단독·다가구는 대지면적 기준 (건물값 포함 대지 평당가)
      const area = kind === 'land' ? num(it.dealArea) : kind === 'commercial' ? num(it.buildingAr) : kind === 'house' ? num(it.plottageAr) : num(it.excluUseAr);
      out.push({
        ym, day: num(it.dealDay) || null, dong: (it.umdNm ?? '').trim(), jibun: (it.jibun ?? '').trim(),
        name: (it.offiNm ?? it.mhouseNm ?? it.aptNm ?? '').trim(), areaM2: area, priceManwon: num(it.dealAmount),
        ...(kind === 'land' ? { share: /지분/.test(it.shareDealingType ?? '') } : {}),
        floor: it.floor ? num(it.floor) : null, buildYear: it.buildYear ? num(it.buildYear) : null,
        use: kind === 'land' ? [it.jimok, it.landUse].filter(Boolean).join(' · ') : kind === 'commercial' ? (it.buildingUse ?? '') : kind === 'house' ? [it.houseType, it.totalFloorAr ? `연면적 ${num(it.totalFloorAr)}㎡` : ''].filter(Boolean).join(' · ') : '',
      });
    }
    const total = num(text.match(/<totalCount>([^<]*)<\/totalCount>/)?.[1]);
    if (page * 1000 >= total) break;
  }
  return out;
}

/** 보관 자료가 있으면 그것을, 없거나 오래됐으면 새로 받아 보관 */
async function rtmsCached(service: Db, kind: TradeKind, lawdCd: string, ym: string, force = false): Promise<Record<string, unknown>[]> {
  const { data } = await service.from('market_trades').select('rows, fetched_at').eq('lawd_cd', lawdCd).eq('kind', kind).eq('ym', ym).maybeSingle();
  const recent = ym >= kstYm(2);
  // 토지는 지분거래 표시(share)가 없던 예전 보관분을 한 번 다시 받는다
  const oldLand = kind === 'land' && Array.isArray(data?.rows) && (data!.rows as Record<string, unknown>[]).length > 0 && !('share' in (data!.rows as Record<string, unknown>[])[0]);
  const stale = !data || force || oldLand || (recent && Date.now() - new Date(data.fetched_at).getTime() > 7 * 86400_000);
  if (!stale) return (data!.rows ?? []) as Record<string, unknown>[];
  const rows = await rtmsMonth(kind, lawdCd, ym);
  await service.from('market_trades').upsert({ lawd_cd: lawdCd, kind, ym, rows, fetched_at: new Date().toISOString() });
  return rows;
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const t = items[i++]; await fn(t); } }));
}

async function feasCaller(authHeader: string): Promise<Response | null> {
  const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: auth } = await caller.auth.getUser();
  if (!auth.user) return json({ error: '로그인이 필요합니다.' }, 401);
  const { data: allowed } = await caller.rpc('can_feasibility');
  if (allowed !== true) return json({ error: '사업성 검토는 지정된 사람만 쓸 수 있습니다.' }, 403);
  return null;
}

/** 사업지 주변 실거래 (같은 법정동) */
/** 반경 안에 걸치는 법정동 (브이월드 행정구역 읍면동 지도, 사각형으로 넉넉히 찾는다) */
async function nearbyDongs(lat: number, lng: number, radiusM: number): Promise<{ lawdCd: string; dong: string; prefix: string }[]> {
  const vkey = vworldKey();
  if (!vkey) return [];
  const domain = await vworldDomain(vkey);
  const dLat = radiusM / 110_540, dLng = radiusM / (111_320 * Math.cos(lat * Math.PI / 180));
  const u = new URL('https://api.vworld.kr/req/data');
  Object.entries({ service: 'data', request: 'GetFeature', data: 'LT_C_ADEMD_INFO', key: vkey, domain, format: 'json', crs: 'EPSG:4326', size: '100', page: '1', geometry: 'false', attribute: 'true',
    geomFilter: `BOX(${lng - dLng},${lat - dLat},${lng + dLng},${lat + dLat})` }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await (await fetch(u.toString(), { signal: AbortSignal.timeout(12_000) })).json().catch(() => null);
  const feats = (r?.response?.result?.featureCollection?.features ?? []) as { properties?: Record<string, string> }[];
  const out = feats.map((f) => f.properties ?? {}).filter((p) => /^\d{8,10}$/.test(String(p.emd_cd ?? '')) && p.emd_kor_nm)
    .map((p) => ({ lawdCd: String(p.emd_cd).slice(0, 5), dong: String(p.emd_kor_nm).trim(), prefix: String(p.full_nm ?? '').trim() }));
  return out.filter((x, i) => out.findIndex((y) => y.lawdCd === x.lawdCd && y.dong === x.dong) === i).slice(0, 40);
}
const distM = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371_000, rad = Math.PI / 180;
  const dLa = (b.lat - a.lat) * rad, dLn = (b.lng - a.lng) * rad;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/** 사업지 주변 실거래: 같은 법정동, 또는 반경(m) 안 (반경에 걸치는 동의 거래를 모아 위치를 아는 거래는 실제 거리로 거른다) */
async function trades(service: Db, body: Record<string, unknown>, authHeader: string): Promise<Response> {
  const denied = await feasCaller(authHeader);
  if (denied) return denied;
  if (!dataKey()) return json({ error: '실거래가 조회 키(공공데이터포털)가 아직 설정되지 않았습니다. 관리자에게 알려 주세요.' }, 503);
  const lawdCd = String(body.lawdCd ?? '');
  const dong = String(body.dong ?? '').trim();
  if (!/^\d{5}$/.test(lawdCd) || !dong) return json({ error: '규모 검토에서 주소로 토지 정보를 먼저 찾아 주세요.' }, 400);
  const kinds = (Array.isArray(body.kinds) ? body.kinds : KINDS).filter((k): k is TradeKind => KINDS.includes(k as TradeKind));
  const months = Math.min(36, Math.max(3, Number(body.months) || 24));
  const yms = Array.from({ length: months }, (_, i) => kstYm(months - 1 - i));
  const radiusM = Math.min(3000, Math.max(0, Number(body.radiusM) || 0));
  const site = Number.isFinite(Number(body.lat)) && Number.isFinite(Number(body.lng)) && Number(body.lat) !== 0 ? { lat: Number(body.lat), lng: Number(body.lng) } : null;
  // 조회할 동: 반경이면 반경에 걸치는 동 (옆 구 포함), 아니면 사업지 동 하나
  let areas = [{ lawdCd, dong, prefix: String(body.addrPrefix ?? '').trim() }];
  if (radiusM > 0 && site) {
    const near = await nearbyDongs(site.lat, site.lng, radiusM).catch(() => []);
    if (near.length) areas = [...areas, ...near.filter((x) => !(x.lawdCd === lawdCd && x.dong === dong))];
  }
  const sigungu = [...new Set(areas.map((a) => a.lawdCd))].slice(0, 4);
  const want = new Map(areas.map((a) => [`${a.lawdCd}|${a.dong}`, a.prefix]));
  const jobs = sigungu.flatMap((cd) => kinds.flatMap((kind) => yms.map((ym) => ({ cd, kind, ym }))));
  const got: Record<string, unknown>[] = [];
  let failed = 0;
  let lastErr = '';
  const errs = new Map<TradeKind, string>();
  const started = Date.now();
  await pool(jobs, 8, async ({ cd, kind, ym }) => {
    if (Date.now() - started > 100_000) { failed++; return; }
    try { (await rtmsCached(service, kind, cd, ym)).forEach((r) => { const k = `${cd}|${String(r.dong)}`; if (want.has(k)) got.push({ ...r, kind, lawdCd: cd, prefix: want.get(k) }); }); }
    catch (e) { failed++; lastErr = e instanceof Error ? e.message : ''; errs.set(kind, lastErr.slice(0, 120)); }
  });
  const KLABEL: Record<TradeKind, string> = { land: '토지', officetel: '오피스텔', rowhouse: '연립·다세대', commercial: '상업·업무', apt: '아파트', presale: '분양권', house: '단독·다가구' };
  // 활용신청 전이라 키가 안 맞는 종류는 따로 알린다
  const keyMiss = [...errs].filter(([, m]) => /서비스키|SERVICE_KEY|SERVICE KEY|등록되지/.test(m)).map(([k]) => k);
  keyMiss.forEach((k) => errs.delete(k));
  if (keyMiss.length) failed = Math.max(0, failed - keyMiss.length * yms.length * sigungu.length);
  if (failed === jobs.length) return json({ error: lastErr || '실거래가를 가져오지 못했습니다.' }, 502);

  // 위치: 지번이 다 나온 거래만 (토지는 일부 가려져 나와 뺀다), 한 번 찾은 위치는 보관
  const vkey = vworldKey();
  const domain = vkey ? await vworldDomain(vkey) : '';
  const addrOf = (t: Record<string, unknown>) => `${String(t.prefix ?? '')} ${t.jibun}`.trim();
  const coords = new Map<string, { lat: number; lng: number } | null>();
  const addrs = [...new Set(got.filter((t) => t.kind !== 'land' && t.prefix && /^\d+(-\d+)?$/.test(String(t.jibun))).map(addrOf))].slice(0, radiusM ? 400 : 60);
  if (vkey && addrs.length) {
    for (let i = 0; i < addrs.length; i += 150) {
      const { data: cached } = await service.from('geocode_cache').select('addr, lat, lng').in('addr', addrs.slice(i, i + 150));
      (cached ?? []).forEach((c) => coords.set(c.addr, c.lat == null ? null : { lat: c.lat, lng: c.lng }));
    }
    const todo = addrs.filter((a) => !coords.has(a)).slice(0, radiusM ? 90 : 40);
    await pool(todo, 6, async (addr) => {
      if (Date.now() - started > 130_000) return;
      try {
        const u = new URL('https://api.vworld.kr/req/address');
        Object.entries({ service: 'address', request: 'getcoord', version: '2.0', crs: 'epsg:4326', address: addr, refine: 'true', simple: 'true', format: 'json', type: 'parcel', key: vkey, domain }).forEach(([k, v]) => u.searchParams.set(k, v));
        const r = await (await fetch(u.toString(), { signal: AbortSignal.timeout(8000) })).json();
        const pt = r?.response?.result?.point;
        const c = pt ? { lat: Number(pt.y), lng: Number(pt.x) } : null;
        coords.set(addr, c);
        // 진짜 결과(찾음·없음)만 보관한다 (키·접속 오류는 보관하지 않고 다음에 다시)
        if (c || r?.response?.status === 'NOT_FOUND') await service.from('geocode_cache').upsert({ addr, lat: c?.lat ?? null, lng: c?.lng ?? null });
      } catch { /* 위치 없이 */ }
    });
  }
  let outside = 0;
  const list = got.map((t, i): Record<string, unknown> => {
    const c = coords.get(addrOf(t)) ?? null;
    const dist = c && site ? Math.round(distM(site, c)) : null;
    const { prefix: _p, lawdCd: _l, ...rest } = t;
    return { id: `t${i}`, ...rest, lat: c?.lat ?? null, lng: c?.lng ?? null, dist };
  }).filter((t) => { const out = radiusM > 0 && t.dist != null && Number(t.dist) > radiusM; if (out) outside++; return !out; })
    .sort((a, b) => String(b.ym).localeCompare(String(a.ym)) || Number(b.day ?? 0) - Number(a.day ?? 0));
  const notes = [
    keyMiss.length ? `${keyMiss.map((k) => KLABEL[k]).join('·')} 실거래는 공공데이터포털 활용신청이 끝나면 나옵니다.` : '',
    failed ? `${failed}개 달 자료를 아직 못 받았습니다 (${[...errs].map(([k, m]) => `${KLABEL[k]}: ${m}`).join(' / ') || '시간 초과'}). 잠시 뒤 [다시 불러오기]를 눌러 주세요.` : '',
    radiusM ? `반경 ${radiusM >= 1000 ? `${radiusM / 1000}km` : `${radiusM}m`}에 걸치는 동 ${areas.length}곳의 거래를 모아, 위치를 아는 거래는 실제 거리로 걸렀습니다${outside ? ` (반경 밖 ${outside}건 제외)` : ''}. 토지·단독다가구는 지번이 가려져 나와 동 단위로만 거릅니다.` : '토지 거래는 지번 일부가 가려져 나와 지도에는 찍지 않습니다.',
  ].filter(Boolean);
  return json({
    trades: list, from: yms[0], to: yms[yms.length - 1], site: null, source: 'public', fetchedAt: new Date().toISOString(),
    radiusM, dongs: areas.map((a) => a.dong), note: notes.join(' '),
  });
}

/** 건축물대장 표제부: 지금 서 있는 건물 */
async function buildings(body: Record<string, unknown>, authHeader: string): Promise<Response> {
  const denied = await feasCaller(authHeader);
  if (denied) return denied;
  if (!dataKey()) return json({ error: '건축물대장 조회 키(공공데이터포털)가 아직 설정되지 않았습니다.' }, 503);
  const pnu = String(body.pnu ?? '');
  if (!/^\d{19}$/.test(pnu)) return json({ error: '필지 번호가 없습니다. 주소로 토지 정보를 먼저 찾아 주세요.' }, 400);
  const u = new URL('https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo');
  Object.entries({ serviceKey: dataKey(), sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10), platGbCd: pnu[10] === '2' ? '1' : '0', bun: pnu.slice(11, 15), ji: pnu.slice(15, 19), numOfRows: '100', pageNo: '1', _type: 'json' })
    .forEach(([k, v]) => u.searchParams.set(k, v));
  try {
    const res = await fetch(u.toString(), { signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    let items: Record<string, unknown>[] = [];
    const code = text.match(/<resultCode>([^<]*)<\/resultCode>/)?.[1] ?? (() => { try { return String(JSON.parse(text)?.response?.header?.resultCode ?? ''); } catch { return ''; } })();
    if (!res.ok || (code && !/^0+$/.test(code))) {
      const msg = text.match(/<(?:resultMsg|returnAuthMsg)>([^<]*)</)?.[1] ?? (() => { try { return String(JSON.parse(text)?.response?.header?.resultMsg ?? ''); } catch { return ''; } })() ?? `HTTP ${res.status}`;
      return json({ error: `건축물대장 조회 오류: ${msg || `HTTP ${res.status}`}` }, 502);
    }
    try {
      const j = JSON.parse(text);
      const it = j?.response?.body?.items?.item;
      items = Array.isArray(it) ? it : it ? [it] : [];
    } catch { items = xmlItems(text); }
    return json({ buildings: items.map((b) => ({
      name: String(b.bldNm ?? '').trim(), mainUse: String(b.mainPurpsCdNm ?? '').trim(), structure: String(b.strctCdNm ?? '').trim(),
      totalM2: num(b.totArea), archM2: num(b.archArea), floorsAbove: num(b.grndFlrCnt), floorsBelow: num(b.ugrndFlrCnt),
      approvedOn: /^\d{8}$/.test(String(b.useAprDay ?? '').trim()) ? String(b.useAprDay).trim().replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') : null,
    })) });
  } catch (e) {
    return json({ error: `건축물대장을 가져오지 못했습니다. (${e instanceof Error ? e.message : ''})` }, 502);
  }
}

/* ───────────── 사업지 주변 학교 · 상권 (카카오 로컬 + 소상공인 상가정보) ───────────── */
// 키: KAKAO_REST_KEY (카카오 개발자 앱의 REST API 키) · DATA_GO_KR_KEY (소상공인시장진흥공단 상가(상권)정보 활용신청 필요)

const kakaoKey = () => (Deno.env.get('KAKAO_REST_KEY') ?? '').trim().replace(/^["']|["']$/g, '').trim();
/** 카카오 카테고리 코드 → 이름 (학교 탭 · 상권 탭에서 개수를 센다) */
const KAKAO_CATS: Record<string, string> = {
  SC4: '학교', PS3: '어린이집·유치원', AC5: '학원', SW8: '지하철역', MT1: '대형마트', CS2: '편의점', FD6: '음식점', CE7: '카페', HP8: '병원', PM9: '약국', BK9: '은행',
};
async function kakaoCategory(code: string, lat: number, lng: number, radius: number, pages: number): Promise<{ total: number; docs: Record<string, string>[]; err?: string }> {
  const docs: Record<string, string>[] = [];
  let total = 0;
  for (let page = 1; page <= pages; page++) {
    const u = new URL('https://dapi.kakao.com/v2/local/search/category.json');
    Object.entries({ category_group_code: code, x: String(lng), y: String(lat), radius: String(Math.min(20000, radius)), sort: 'distance', page: String(page), size: '15' }).forEach(([k, v]) => u.searchParams.set(k, v));
    const res = await fetch(u.toString(), { headers: { Authorization: `KakaoAK ${kakaoKey()}` }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) { const t = await res.text(); return { total, docs, err: `카카오 ${res.status} ${t.slice(0, 120)}` }; }
    const j = await res.json();
    total = Number(j?.meta?.total_count ?? 0);
    docs.push(...((j?.documents ?? []) as Record<string, string>[]));
    if (j?.meta?.is_end !== false) break;
  }
  return { total, docs };
}

/** 학교 · 상권 요약: 학교는 목록(거리순), 나머지는 개수. 상가정보 API가 되면 업종 대분류별 개수도 */
async function nearby(body: Record<string, unknown>, authHeader: string): Promise<Response> {
  const denied = await feasCaller(authHeader);
  if (denied) return denied;
  const lat = Number(body.lat), lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !lat) return json({ error: '사업지 위치가 없습니다. 주소로 토지 정보를 먼저 찾아 주세요.' }, 400);
  const radius = Math.min(3000, Math.max(100, Number(body.radiusM) || 1000));
  const notes: string[] = [];
  let schools: Record<string, unknown>[] = [];
  const counts: { code: string; label: string; count: number }[] = [];
  if (kakaoKey()) {
    const sc = await kakaoCategory('SC4', lat, lng, radius, 3);
    if (sc.err) notes.push(`학교 검색 오류: ${sc.err}`);
    schools = sc.docs.map((d) => ({ name: d.place_name, kind: String(d.category_name ?? '').split('>').pop()?.trim() ?? '학교', address: d.road_address_name || d.address_name, dist: Number(d.distance) || null, lat: Number(d.y), lng: Number(d.x), url: d.place_url }));
    counts.push({ code: 'SC4', label: KAKAO_CATS.SC4, count: sc.total });
    await pool(Object.keys(KAKAO_CATS).filter((c) => c !== 'SC4'), 4, async (code) => {
      const r = await kakaoCategory(code, lat, lng, radius, 1).catch((e) => ({ total: 0, docs: [], err: String(e) }));
      if (r.err) notes.push(`${KAKAO_CATS[code]}: ${r.err}`);
      counts.push({ code, label: KAKAO_CATS[code], count: r.total });
    });
    counts.sort((a, b) => Object.keys(KAKAO_CATS).indexOf(a.code) - Object.keys(KAKAO_CATS).indexOf(b.code));
  } else notes.push('학교·편의시설 검색 키(카카오 REST 키)가 아직 등록되지 않았습니다.');

  // 소상공인 상가정보: 반경 안 상가업소 → 업종 대분류별 개수
  let stores: { label: string; count: number }[] | null = null;
  let storeTotal = 0;
  if (dataKey()) {
    try {
      const by = new Map<string, number>();
      for (let page = 1; page <= 6; page++) {
        const u = new URL('https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInRadius');
        Object.entries({ serviceKey: dataKey(), pageNo: String(page), numOfRows: '1000', radius: String(radius), cx: String(lng), cy: String(lat), type: 'json' }).forEach(([k, v]) => u.searchParams.set(k, v));
        const res = await fetch(u.toString(), { signal: AbortSignal.timeout(15_000) });
        const text = await res.text();
        let j: Record<string, any> | null = null; // eslint-disable-line @typescript-eslint/no-explicit-any
        try { j = JSON.parse(text); } catch { j = null; }
        const code = String(j?.header?.resultCode ?? text.match(/<resultCode>([^<]*)</)?.[1] ?? '');
        if (!res.ok || !j || (code && code !== '00')) {
          const msg = String(j?.header?.resultMsg ?? text.match(/<(?:resultMsg|returnAuthMsg)>([^<]*)</)?.[1] ?? `HTTP ${res.status}`);
          throw new Error(/서비스키|SERVICE_KEY|등록되지/.test(msg) ? '상가(상권)정보 활용신청이 끝나면 업종별 개수가 나옵니다.' : code === '03' ? 'NODATA' : `상가정보 조회 오류: ${msg.slice(0, 80)}`);
        }
        const items = (j?.body?.items ?? []) as Record<string, string>[];
        storeTotal = Number(j?.body?.totalCount ?? items.length);
        items.forEach((it) => { const k = String(it.indsLclsNm ?? '기타').trim() || '기타'; by.set(k, (by.get(k) ?? 0) + 1); });
        if (page * 1000 >= storeTotal) break;
      }
      stores = [...by].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      if (m === 'NODATA') stores = [];
      else notes.push(m || '상가정보를 가져오지 못했습니다.');
    }
  }
  return json({ radiusM: radius, schools, counts, stores, storeTotal, notes, source: 'public', fetchedAt: new Date().toISOString() });
}

/** 배경지도 키 (브이월드 2D 지도는 화면에서 키를 쓴다. 볼 수 있는 사람에게만) */
async function mapKey(authHeader: string): Promise<Response> {
  const denied = await feasCaller(authHeader);
  if (denied) return denied;
  return json({ key: vworldKey() || null });
}

/** 예약 작업: 시장 동향 자료를 한 번에 조금씩 모으고(하루 호출 한도 안에서) 분기별 통계를 다시 계산한다 */
async function marketStep(service: Db, body: Record<string, unknown>): Promise<Response> {
  const { data: sec } = await service.from('app_secrets').select('value').eq('key', 'cron_secret').maybeSingle();
  if (!sec?.value || body.secret !== sec.value) return json({ error: 'forbidden' }, 403);
  if (!dataKey()) return json({ skipped: 'no key' });
  const yms = Array.from({ length: 24 }, (_, i) => kstYm(24 - i)); // 지난달까지 24개월
  const { data: have } = await service.from('market_trades').select('lawd_cd, kind, ym, fetched_at').in('lawd_cd', MARKET_REGIONS).gte('ym', yms[0]);
  const seen = new Map((have ?? []).map((h) => [`${h.lawd_cd}|${h.kind}|${h.ym}`, new Date(h.fetched_at).getTime()]));
  const todo: { lawdCd: string; kind: TradeKind; ym: string }[] = [];
  for (const ym of [...yms].reverse()) for (const kind of MARKET_KINDS) for (const lawdCd of MARKET_REGIONS) {
    const t = seen.get(`${lawdCd}|${kind}|${ym}`);
    if (t == null || (ym >= kstYm(2) && Date.now() - t > 7 * 86400_000)) todo.push({ lawdCd, kind, ym });
  }
  const total = MARKET_REGIONS.length * MARKET_KINDS.length * yms.length;
  // 종류별로 번갈아 (한 종류가 막혀도 다른 종류는 계속 모인다)
  const byKind = MARKET_KINDS.map((k) => todo.filter((t) => t.kind === k));
  const mixed: typeof todo = [];
  for (let i = 0; mixed.length < todo.length; i++) for (const q of byKind) if (q[i]) mixed.push(q[i]);
  const batch = mixed.slice(0, Number(body.limit) || 120);
  const touched = new Set<string>();
  const blocked = new Set<TradeKind>();
  let failed = 0;
  let skipped = 0;
  let lastErr = '';
  await pool(batch, 4, async (j) => {
    if (blocked.has(j.kind)) { skipped++; return; }
    try { await rtmsCached(service, j.kind, j.lawdCd, j.ym, true); touched.add(`${j.lawdCd}|${j.kind}`); }
    catch (e) {
      failed++;
      const m = e instanceof Error ? e.message : '';
      lastErr = `${j.kind}: ${m}`.slice(0, 160);
      // 키가 안 맞거나 하루 한도를 넘으면 이번에는 그 종류를 더 부르지 않는다
      if (/등록되지 않은|SERVICE_KEY|한도|LIMITED|초과|EXCEED/i.test(m)) blocked.add(j.kind);
    }
  });
  // 통계: 바뀐 지역·종류만 다시 계산 (분기별 평당가 중위값·거래 수)
  for (const key of touched) {
    const [lawdCd, kind] = key.split('|');
    const { data: rows } = await service.from('market_trades').select('ym, rows').eq('lawd_cd', lawdCd).eq('kind', kind).gte('ym', yms[0]);
    const byQ = new Map<string, number[]>();
    for (const r of rows ?? []) {
      const q = `${String(r.ym).slice(0, 4)}Q${Math.floor((Number(String(r.ym).slice(5, 7)) - 1) / 3) + 1}`;
      const arr = byQ.get(q) ?? [];
      for (const t of (r.rows ?? []) as Record<string, number>[]) if (t.areaM2 > 0 && t.priceManwon > 0) arr.push(t.priceManwon / (t.areaM2 / 3.305785));
      byQ.set(q, arr);
    }
    const up = [...byQ.entries()].map(([quarter, xs]) => {
      const s = xs.sort((a, b) => a - b);
      const mid = s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
      return { region_code: lawdCd, kind, quarter, median: mid == null ? null : Math.round(mid), count: s.length, updated_at: new Date().toISOString() };
    });
    if (up.length) await service.from('market_stats').upsert(up);
  }
  const done = total - Math.max(0, todo.length - (batch.length - failed - skipped));
  await service.from('app_settings').upsert({ key: 'market_status', value: { updatedAt: new Date().toISOString(), done, total }, updated_at: new Date().toISOString() });
  return json({ fetched: batch.length - failed - skipped, failed, skipped, remaining: todo.length - (batch.length - failed - skipped), ...(blocked.size ? { blocked: [...blocked] } : {}), ...(lastErr ? { error: lastErr } : {}) });
}

/* ───────────── 사업성 검토: 뉴스·법령·공고 모으기 (예약 작업, 평일 아침) ───────────── */
// 구글 뉴스 RSS(키 없음)로 키워드별 최근 2일 기사, 법령 개정·입법예고, 국토부·LH 공고를 모은다. 같은 링크는 한 번만
const NEWS_FIXED: { q: string; kind: 'law' | 'notice'; topic: string }[] = [
  { q: '입법예고 주택법', kind: 'law', topic: 'law' }, { q: '입법예고 건축법', kind: 'law', topic: 'law' }, { q: '국토계획법 개정', kind: 'law', topic: 'law' },
  { q: '주차장법 개정', kind: 'law', topic: 'law' }, { q: '도시계획 조례 개정 서울', kind: 'law', topic: 'law' }, { q: '도시계획 조례 개정 경기', kind: 'law', topic: 'law' }, { q: '도시계획 조례 개정 인천', kind: 'law', topic: 'law' },
  { q: 'LH 신축매입약정 공고', kind: 'notice', topic: 'lh' }, { q: '국토교통부 보도자료 주택', kind: 'notice', topic: 'gov' },
];
/** 전 직원 뉴스 항목 기본값 (관리자가 바꾸면 app_settings 'news_topics') — 화면 src/lib/news.ts DEFAULT_TOPICS와 같다 */
const NEWS_TOPICS: { key: string; keywords: string[] }[] = [
  { key: 'gov', keywords: ['건설현장 AI 전환 지원', '스마트건설 지원사업', '중소건설사 지원사업'] },
  { key: 'law', keywords: ['건축법 개정', '주택법 개정', '건설산업기본법 개정'] },
  { key: 'safety', keywords: ['건설현장 중대재해', '건설현장 사고', '산업안전보건 지침'] },
  { key: 'cost', keywords: ['철근 가격', '레미콘 가격', '건설공사비지수'] },
  { key: 'lh', keywords: ['LH 신축매입약정', 'LH 매입임대', '공공주택 입찰 공고'] },
  { key: 'realty', keywords: ['부동산 PF', '분양가', '오피스텔 분양', '도시형생활주택'] },
  { key: 'church', keywords: ['교회 건축', '교회 신축', '교회 리모델링'] },
  { key: 'interior', keywords: ['인테리어 트렌드', '리모델링 시장', '상업공간 인테리어'] },
  { key: 'hr', keywords: ['근로기준법 개정', '최저임금', '건설업 세무'] },
  { key: 'industry', keywords: ['건설사 AI', '스마트건설', '건설업계 동향'] },
];
async function newsCollect(service: Db, body: Record<string, unknown>): Promise<Response> {
  const { data: sec } = await service.from('app_secrets').select('value').eq('key', 'cron_secret').maybeSingle();
  if (!sec?.value || body.secret !== sec.value) return json({ error: 'forbidden' }, 403);
  const [{ data: cfg }, { data: tp }] = await Promise.all([
    service.from('feasibility_config').select('value').eq('id', 1).maybeSingle(),
    service.from('app_settings').select('value').eq('key', 'news_topics').maybeSingle(),
  ]);
  const topics = (Array.isArray(tp?.value?.topics) && tp!.value.topics.length ? tp!.value.topics : NEWS_TOPICS) as { key: string; keywords: string[] }[];
  // 사업성 검토 [설정 → 뉴스 키워드]는 '부동산·분양 시장' 항목에 더한다
  const feasKws = (Array.isArray(cfg?.value?.newsKeywords) ? cfg!.value.newsKeywords as string[] : []).slice(0, 20);
  const seenQ = new Set<string>();
  const queries = [
    ...NEWS_FIXED,
    ...topics.flatMap((t) => (t.keywords ?? []).slice(0, 8).map((q) => ({ q, kind: 'news' as const, topic: t.key }))),
    ...feasKws.map((q) => ({ q, kind: 'news' as const, topic: 'realty' })),
  ].filter((x) => x.q && !seenQ.has(x.q) && seenQ.add(x.q)).slice(0, 90);
  const unesc = (t: string) => t.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
  const rows: Record<string, unknown>[] = [];
  let failed = 0;
  await pool(queries, 4, async ({ q, kind, topic }) => {
    try {
      const u = `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:2d`)}&hl=ko&gl=KR&ceid=KR:ko`;
      const xml = await (await fetch(u, { signal: AbortSignal.timeout(12_000) })).text();
      for (const m of [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 15)) {
        const it = m[1];
        const title = unesc(it.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '');
        const link = unesc(it.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '');
        const source = unesc(it.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] ?? '');
        const pub = it.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1];
        if (!title || !/^https?:\/\//.test(link)) continue;
        const d = pub ? new Date(pub) : new Date();
        rows.push({ kind, topic, title: source && title.endsWith(` - ${source}`) ? title.slice(0, -(source.length + 3)) : title, url: link, source, keyword: q, published_at: (isNaN(d.getTime()) ? new Date() : d).toISOString() });
      }
    } catch { failed++; }
  });
  // 같은 제목(여러 언론 동시 보도)은 하나만
  const seen = new Set<string>();
  const uniq = rows.filter((r) => { const k = String(r.title).replace(/\s+/g, '').slice(0, 40); if (seen.has(k)) return false; seen.add(k); return true; });
  let added = 0;
  for (let i = 0; i < uniq.length; i += 100) {
    const { data } = await service.from('feasibility_news').upsert(uniq.slice(i, i + 100), { onConflict: 'url', ignoreDuplicates: true }).select('id');
    added += data?.length ?? 0;
  }
  await service.from('feasibility_news').delete().lt('published_at', new Date(Date.now() - 60 * 86400_000).toISOString());
  const { data: prev } = await service.from('app_settings').select('value').eq('key', 'news_status').maybeSingle();
  await service.from('app_settings').upsert({ key: 'news_status', value: { ...(prev?.value ?? {}), updatedAt: new Date().toISOString() }, updated_at: new Date().toISOString() });
  return json({ queries: queries.length, found: uniq.length, added, failed });
}

/* ───────────── 사업성 검토: 법령·조례 개정 감시 (예약 작업, 매주 월요일 아침) ───────────── */
// 법제처 국가법령정보 OPEN API(LAW_OC)로 사업성 계산이 기대는 법령·조례의 최신 공포일·시행일을 확인한다
// 지난번과 공포번호·공포일이 달라졌으면 '개정 감지'로 기록하고, 뉴스·법령 목록에 올려 08:30 알림으로 알린다
const LAW_WATCH_LAWS = ['건축법', '건축법 시행령', '국토의 계획 및 이용에 관한 법률 시행령', '주차장법 시행령', '주택건설기준 등에 관한 규정', '농지법 시행령', '지방세법'];
const GG_CITIES = ['수원시', '성남시', '고양시', '용인시', '부천시', '안산시', '안양시', '남양주시', '화성시', '평택시', '의정부시', '시흥시', '파주시', '김포시', '광명시', '광주시', '군포시', '하남시', '오산시', '이천시', '안성시', '의왕시', '양주시', '구리시', '포천시', '여주시', '동두천시', '과천시', '가평군', '양평군', '연천군'];
function lawWatchList(): { key: string; target: 'law' | 'ordin'; name: string; org?: string }[] {
  const out: { key: string; target: 'law' | 'ordin'; name: string; org?: string }[] = LAW_WATCH_LAWS.map((name) => ({ key: `law:${name}`, target: 'law', name }));
  const ord = (org: string, name: string) => out.push({ key: `ordin:${org}|${name}`, target: 'ordin', name, org });
  ord('서울특별시', '서울특별시 도시계획 조례'); ord('서울특별시', '서울특별시 건축 조례'); ord('서울특별시', '서울특별시 주차장 설치 및 관리 조례');
  ord('인천광역시', '인천광역시 도시계획 조례'); ord('인천광역시', '인천광역시 건축 조례');
  for (const c of GG_CITIES) {
    ord(`경기도 ${c}`, c === '가평군' || c === '연천군' ? `${c} 군계획 조례` : `${c} 도시계획 조례`);
    ord(`경기도 ${c}`, `${c} 건축 조례`);
  }
  return out;
}
async function lawWatch(service: Db, body: Record<string, unknown>): Promise<Response> {
  const { data: sec } = await service.from('app_secrets').select('value').eq('key', 'cron_secret').maybeSingle();
  if (!sec?.value || body.secret !== sec.value) return json({ error: 'forbidden' }, 403);
  const oc = (Deno.env.get('LAW_OC') ?? '').trim();
  const { data: prevRow } = await service.from('app_settings').select('value').eq('key', 'law_watch').maybeSingle();
  const prev = (prevRow?.value ?? {}) as { items?: Record<string, Record<string, unknown>> };
  const items: Record<string, Record<string, unknown>> = { ...(prev.items ?? {}) };
  const save = (extra: Record<string, unknown>) => service.from('app_settings').upsert({ key: 'law_watch', value: { checkedAt: new Date().toISOString(), items, ...extra }, updated_at: new Date().toISOString() });
  if (!oc) { await save({ error: '법제처 인증키(LAW_OC)가 서버에 없습니다.' }); return json({ error: 'LAW_OC 없음' }, 503); }
  const list = lawWatchList();
  const missing: string[] = [];
  const news: Record<string, unknown>[] = [];
  let changed = 0, failed = 0, lastErr = '';
  await pool(list, 3, async (w) => {
    try {
      const u = new URL('https://www.law.go.kr/DRF/lawSearch.do');
      Object.entries({ OC: oc, target: w.target, type: 'JSON', query: w.name, display: '100' }).forEach(([k, v]) => u.searchParams.set(k, v));
      const res = await fetch(u.toString(), { signal: AbortSignal.timeout(20_000) });
      const j = await res.json();
      const box = j?.LawSearch ?? j?.OrdinSearch ?? {};
      const raw = box.law ?? box.ordin ?? [];
      const rows = (Array.isArray(raw) ? raw : [raw]) as Record<string, string>[];
      // 조례 이름의 띄어쓰기는 지자체마다 다르다 (예: '연천군 군계획조례')
      const nk = (x: unknown) => String(x ?? '').replace(/\s/g, '');
      const hit = rows.find((r) => nk(r['법령명한글'] ?? r['자치법규명']) === nk(w.name) && (!w.org || r['지자체기관명'] === w.org));
      if (!hit) { missing.push(w.name); return; }
      const now = { key: w.key, name: w.name, org: w.org ?? null, promulgated: String(hit['공포일자'] ?? ''), effective: String(hit['시행일자'] ?? ''), no: String(hit['공포번호'] ?? ''), kind: String(hit['제개정구분명'] ?? '') };
      const old = items[w.key];
      const isChange = !!old && (old.promulgated !== now.promulgated || old.no !== now.no);
      items[w.key] = { ...now, changedAt: isChange ? new Date().toISOString() : (old?.changedAt ?? null) };
      if (isChange) {
        changed++;
        const fmt = (x: string) => (/^\d{8}$/.test(x) ? `${x.slice(0, 4)}.${Number(x.slice(4, 6))}.${Number(x.slice(6))}` : x);
        news.push({ kind: 'law', title: `[개정 감지] ${w.name} — ${fmt(now.promulgated)} 공포 · ${fmt(now.effective)} 시행 (${now.kind}). 법규 기준표 확인 필요`, url: `https://www.law.go.kr/${w.target === 'law' ? '법령' : '자치법규'}/${encodeURIComponent(w.name.replace(w.target === 'ordin' ? /\s/g : /^$/, ''))}?v=${now.no}-${now.promulgated}`, source: '법제처 국가법령정보', keyword: '법규 기준표', topic: 'law', published_at: new Date().toISOString() });
      }
    } catch (e) { failed++; lastErr = e instanceof Error ? e.message : String(e); }
  });
  if (news.length) await service.from('feasibility_news').upsert(news, { onConflict: 'url', ignoreDuplicates: true });
  await save({ error: failed ? `${failed}건 조회 실패 (${lastErr.slice(0, 80)})` : null, missing });
  return json({ watched: list.length, found: list.length - missing.length - failed, changed, failed, missing: missing.length });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const url = Deno.env.get('SUPABASE_URL')!;
  const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const body = await req.json().catch(() => ({}));
  // 업무 분석: 예약 작업(비밀값) 또는 찐관리자(admin 계정)
  if (body.mode === 'workmap' || body.mode === 'workmap-collect' || body.mode === 'workmap-plan' || body.mode === 'workmap-start') return workmap(service, body, req.headers.get('Authorization') ?? '');
  if (body.mode === 'library-ask' || body.mode === 'library-summary') return library(service, body, req.headers.get('Authorization') ?? '');
  // 이슈 기록장: 예약 작업(비밀값) 또는 찐관리자(admin 계정)
  if (body.mode === 'issues-scan' || body.mode === 'issues-step') return issues(service, body, req.headers.get('Authorization') ?? '');
  // 관리자 AI 비서: 찐관리자(admin 계정)만
  if (body.mode === 'assistant') return assistant(service, body, req.headers.get('Authorization') ?? '');
  // 사업성 검토 토지 정보: 볼 수 있는 사람만 (AI 없음)
  if (body.mode === 'land') return land(body, req.headers.get('Authorization') ?? '');
  // 사업성 검토 3단계: 실거래가·건축물대장·배경지도 키(지정한 사람), 시장 동향 모으기(예약 작업)
  if (body.mode === 'trades') return trades(service, body, req.headers.get('Authorization') ?? '');
  if (body.mode === 'buildings') return buildings(body, req.headers.get('Authorization') ?? '');
  if (body.mode === 'map-key') return mapKey(req.headers.get('Authorization') ?? '');
  if (body.mode === 'nearby') return nearby(body, req.headers.get('Authorization') ?? '');
  if (body.mode === 'market-step') return marketStep(service, body);
  if (body.mode === 'news-collect') return newsCollect(service, body);
  if (body.mode === 'law-watch') return lawWatch(service, body);
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth } = await caller.auth.getUser();
  if (!auth.user) return json({ error: '로그인이 필요합니다.' }, 401);
  const { data: actor } = await service.from('members').select('is_ceo, is_admin, active').eq('id', auth.user.id).single();
  // 현장 기간 요약은 대표·관리자, 주간 요약은 대표만
  const siteMode = body.mode === 'site';
  const askMode = body.mode === 'ask';
  const safetyMode = body.mode === 'safety';
  const ocrMode = body.mode === 'ocr';
  if (!actor?.active || !(actor.is_ceo || (siteMode && actor.is_admin) || ocrMode)) {
    return json({ error: siteMode ? '현장 기간 요약은 대표님과 관리자만 만들 수 있습니다.' : askMode ? 'AI 질문은 대표님만 쓸 수 있습니다.' : safetyMode ? '안전 당부 초안은 대표님만 만들 수 있습니다.' : 'AI 요약은 대표님만 만들 수 있습니다.' }, 403);
  }
  const { weekId, sourceUpdatedAt, siteId, months } = body;
  const prompt: string = typeof body.prompt === 'string' ? body.prompt : '';
  if (!ocrMode && (!prompt.trim() || (!askMode && !safetyMode && (siteMode ? typeof siteId !== 'string' : typeof weekId !== 'string')))) return json({ error: '요청 형식이 맞지 않습니다.' }, 400);
  if (prompt.length > 400_000) return json({ error: '보낼 보고가 너무 많습니다. 기간을 줄여 주세요.' }, 413);

  // 글자 없는 자료 읽기: 올린 사람·대표·관리자만, 20MB 이하
  let ocrDoc: { id: string; storage_path: string; file_type: string; file_name: string } | null = null;
  let ocrContent: unknown[] = [];
  if (ocrMode) {
    const { data: d } = await service.from('site_docs').select('id, storage_path, file_type, file_name, uploaded_by, text').eq('id', String(body.docId ?? '')).maybeSingle();
    if (!d) return json({ error: '자료를 찾을 수 없습니다.' }, 404);
    if (d.uploaded_by !== auth.user.id && !actor!.is_ceo && !actor!.is_admin) return json({ error: '올린 사람만 요청할 수 있습니다.' }, 403);
    if (String(d.text ?? '').trim()) return json({ ok: true, skipped: 'has text' });
    if (d.file_type !== 'pdf' && d.file_type !== 'image') return json({ ok: true, skipped: 'not readable' });
    const { data: file } = await service.storage.from('talk-files').download(d.storage_path);
    if (!file) return json({ error: '파일을 찾을 수 없습니다.' }, 404);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 20 * 1024 * 1024) return json({ ok: true, skipped: 'too large' });
    const data = toBase64(bytes);
    ocrDoc = d;
    ocrContent = [
      d.file_type === 'pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
        : { type: 'image', source: { type: 'base64', media_type: file.type || 'image/jpeg', data } },
      { type: 'text', text: '건설 현장 문서(회의록·공사일보·공정표 등)입니다. 보이는 글자를 빠짐없이 그대로 옮겨 적어 주세요. 표는 한 줄에 한 행씩, 칸은 " | "로 나눠 주세요. 설명·요약·머리말은 붙이지 마세요.' },
    ];
  }

  // 관리자가 AI 기능을 꺼 두었으면 요청하지 않는다 (비용 없음)
  const { data: aiRow } = await service.from('app_settings').select('value').eq('key', 'ai_enabled').maybeSingle();
  const ai = { master: true, ask: true, ...((aiRow?.value as Record<string, boolean> | null) ?? {}) };
  if (!ai.master || (askMode && !ai.ask)) return json({ error: '관리자가 AI 기능을 꺼 두었습니다.' }, 403);

  // 관리자 페이지 > 설정에서 고른 모델 (기본 Haiku 5.5)
  const { data: setting } = await service.from('app_settings').select('value').eq('key', 'summary_model').maybeSingle();
  const model = MODELS.includes(setting?.value) ? (setting!.value as string) : MODELS[0];

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ error: 'AI 요약용 API 키가 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.' }, 503);
  const client = new Anthropic({ apiKey });
  // deno-lint-ignore no-explicit-any
  const request: any = ocrMode ? {
    model,
    max_tokens: 16000,
    messages: [{ role: 'user', content: ocrContent }],
  } : {
    model,
    max_tokens: 16000,
    output_config: { effort: 'medium' as const, format: { type: 'json_schema' as const, schema: askMode ? ASK_SCHEMA : safetyMode ? SAFETY_SCHEMA : siteMode ? SITE_SCHEMA : SCHEMA } },
    messages: [{ role: 'user' as const, content: prompt }],
  };
  // 한 달 AI 예산을 다 썼으면 요청하지 않는다
  const budget = await budgetState(service);
  if (budget.spentUsd >= budget.capUsd) return json({ error: `이번 달 AI 예산(${won(budget.capUsd, budget.krwPerUsd)})을 모두 썼습니다. 다음 달 1일에 다시 쓸 수 있습니다.` }, 402);
  let response;
  try {
    // Haiku 5.5는 서버 쪽 거절 대체 모델이 없어 일반 요청으로 보낸다
    response = model === 'claude-haiku-5-5'
      ? await client.messages.create(request)
      : await client.beta.messages.create({ ...request, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'AI 사용량이 많아 잠시 후 다시 시도해 주세요.' }, 429);
    if (e instanceof Anthropic.APIError) return json({ error: billingMessage(e.message) ?? `AI 요청이 실패했습니다 (${e.status ?? '연결 오류'}).` }, 502);
    throw e;
  }

  await recordUsage(service, ocrMode ? 'ocr' : askMode ? 'ask' : safetyMode ? 'safety' : siteMode ? 'site' : 'summary', response.model, response.usage).catch(() => undefined);
  if (response.stop_reason === 'refusal') return json({ error: askMode ? 'AI가 이 질문에 답하지 않았습니다. 질문을 바꿔 보세요.' : 'AI가 이 보고의 요약을 거절했습니다. 원문을 확인해 주세요.' }, 422);
  if (response.stop_reason === 'max_tokens') return json({ error: askMode ? '답이 너무 길어 끊겼습니다. 질문을 좁혀 주세요.' : '보고가 너무 길어 요약이 끊겼습니다.' }, 422);
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');

  if (ocrMode && ocrDoc) {
    const { error } = await service.from('site_docs').update({ text: text.trim().slice(0, 60000) }).eq('id', ocrDoc.id);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, chars: text.length });
  }

  if (safetyMode) {
    try {
      const a = JSON.parse(text) as { tips: { siteId: string; text: string }[] };
      return json({ tips: a.tips, model: response.model });
    } catch {
      return json({ error: '초안을 읽지 못했습니다.' }, 502);
    }
  }

  if (askMode) {
    try {
      const a = JSON.parse(text) as { answer: string; sourceIds: string[] };
      return json({ answer: a.answer, sourceIds: a.sourceIds, model: response.model });
    } catch {
      return json({ error: '답을 읽지 못했습니다. 다시 물어봐 주세요.' }, 502);
    }
  }

  if (siteMode) {
    let site: { overview: string; milestones: { weekId: string; text: string }[]; issues: string[] };
    try {
      site = JSON.parse(text);
    } catch {
      return json({ error: '요약 결과를 읽지 못했습니다. 다시 만들어 주세요.' }, 502);
    }
    const { data: row, error } = await service.from('site_summaries').upsert({
      site_id: siteId,
      months: Number(months) || 3,
      overview: site.overview,
      milestones: site.milestones.slice(0, 8),
      issues: site.issues.slice(0, 5),
      model: response.model,
      generated_at: new Date().toISOString(),
      generated_by: auth.user.id,
    }).select().single();
    if (error) return json({ error: error.message }, 500);
    return json({ summary: row });
  }

  let parsed: { highlights: string[]; siteChanges: { siteId: string; change: string }[] };
  try {
    parsed = JSON.parse(text);
  } catch {
    return json({ error: '요약 결과를 읽지 못했습니다. 다시 만들어 주세요.' }, 502);
  }

  const { data: row, error } = await service.from('ai_summaries').upsert({
    week_id: weekId,
    highlights: parsed.highlights.slice(0, 5),
    site_changes: parsed.siteChanges,
    generated_at: new Date().toISOString(),
    generated_by: auth.user.id,
    model: response.model,
    source_updated_at: sourceUpdatedAt ?? null,
  }).select().single();
  if (error) return json({ error: error.message }, 500);
  return json({ summary: row });
});
