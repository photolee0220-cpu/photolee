// 푸시 알림: 마감 전 미작성자 알림(주간·일일), 피드백 알림(주간·일일), 채팅·공지·문의 알림, 시험 알림
// 호출: 화면(로그인한 직원) → public-key, test / 서버 예약 작업(pg_cron·트리거) → deadline, feedback (cron_secret 확인)
// 알림 서명 키(VAPID)는 처음 필요할 때 만들어 app_secrets에 보관한다
import webpush from 'npm:web-push@3.6.7';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.49.4';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const SUBJECT = 'mailto:admin@sadakdari-report.app';

interface Payload { title: string; body: string; url?: string; tag?: string }
interface Sub { id: string; endpoint: string; p256dh: string; auth: string }

async function secret(db: SupabaseClient, key: string): Promise<string | null> {
  const { data } = await db.from('app_secrets').select('value').eq('key', key).maybeSingle();
  return data?.value ?? null;
}

async function vapid(db: SupabaseClient): Promise<{ publicKey: string; privateKey: string }> {
  let publicKey = await secret(db, 'vapid_public');
  let privateKey = await secret(db, 'vapid_private');
  if (!publicKey || !privateKey) {
    const k = webpush.generateVAPIDKeys();
    // 동시에 두 번 만들어도 먼저 저장된 키를 쓴다
    await db.from('app_secrets').upsert([{ key: 'vapid_public', value: k.publicKey }, { key: 'vapid_private', value: k.privateKey }], { onConflict: 'key', ignoreDuplicates: true });
    publicKey = await secret(db, 'vapid_public');
    privateKey = await secret(db, 'vapid_private');
  }
  return { publicKey: publicKey!, privateKey: privateKey! };
}

/** 이번 보고일 (한국 시간): 월요일이면 오늘, 아니면 다가오는 월요일 */
function currentWeek(now = new Date()): string {
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  const day = kst.getUTCDay();
  kst.setUTCDate(kst.getUTCDate() + ((8 - day) % 7));
  return kst.toISOString().slice(0, 10);
}

/** 오늘 날짜 (한국 시간) */
function todayKst(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 알림 쉬는 시간인지 (한국 시간, 관리자 설정). 예: 22:00~07:00 */
function inQuiet(q: { enabled?: boolean; from?: string; to?: string } | undefined, now = new Date()): boolean {
  if (!q?.enabled || !q.from || !q.to) return false;
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  const cur = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
  const a = mins(q.from); const b = mins(q.to);
  return a <= b ? cur >= a && cur < b : cur >= a || cur < b;
}

/** 알림 본문용: 강조 표시를 빼고 한 줄로 */
const plain = (t: string) => String(t).replace(/\[\/?(b|red|blue|hl)\]/g, '').replace(/\s+/g, ' ').slice(0, 90);

/** 부서 안 보고 부서원(부서장 제외) 중 주간보고를 쓰지 않는 사람: 부서원 주간보고를 켠 부서는 빼지 않는다 */
async function internalMemberIds(db: SupabaseClient): Promise<Set<string>> {
  const { data: depts } = await db.from('departments').select('id, head_id').eq('internal_report', true).eq('internal_weekly', false);
  if (!depts?.length) return new Set();
  const { data: ms } = await db.from('members').select('id, department_id').in('department_id', depts.map((d) => d.id));
  const heads = new Set(depts.map((d) => d.head_id));
  return new Set((ms ?? []).filter((m) => !heads.has(m.id)).map((m) => m.id));
}

/** 공지 받는 사람: 전체 / 본사 / 현장 */
const forAudience = (a: string | null | undefined, p: { affiliation?: string | null }) => !a || a === 'all' || (p.affiliation ?? 'hq') === a;

async function send(db: SupabaseClient, memberIds: string[], payload: Payload, kind: string) {
  // 공지는 휴대폰이 꺼져 있어도 3일 안에 켜면 뜨고, 절전 중에도 바로 깨운다
  const notice = kind.startsWith('notice') || kind.startsWith('urgent');
  if (!memberIds.length) return { sent: 0, failed: 0 };
  const keys = await vapid(db);
  const siteUrl = (await secret(db, 'site_url')) ?? '';
  const { data: subs } = await db.from('push_subscriptions').select('id, endpoint, p256dh, auth').in('member_id', memberIds);
  let sent = 0;
  let failed = 0;
  const gone: string[] = [];
  // '?open=…' 처럼 물음표로 시작하면 사이트 주소 뒤에 붙여 그 화면으로 바로 가게 한다
  const body = JSON.stringify({ ...payload, url: payload.url?.startsWith('?') ? `${siteUrl.replace(/\/?$/, '/')}${payload.url}` : payload.url ?? siteUrl });
  await Promise.all(((subs ?? []) as Sub[]).map(async (s) => {
    try {
      const req = webpush.generateRequestDetails({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
        vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: (notice ? 72 : 6) * 3600, ...(notice ? { urgency: 'high' as const } : {}),
      });
      const res = await fetch(req.endpoint, { method: req.method, headers: req.headers as Record<string, string>, body: req.body as Uint8Array });
      if (res.ok) sent++;
      else {
        failed++;
        if (res.status === 404 || res.status === 410) gone.push(s.id);
      }
    } catch {
      failed++;
    }
  }));
  if (gone.length) await db.from('push_subscriptions').delete().in('id', gone);
  await db.from('push_log').insert({ kind, sent, failed, detail: `${memberIds.length}명 대상, 기기 ${(subs ?? []).length}대${gone.length ? `, 만료 ${gone.length}대 정리` : ''}` });
  return { sent, failed };
}

/** 회사 유튜브 채널의 최근 영상 (채널 RSS). 한 시간 동안은 저장해 둔 목록을 쓴다 */
type Video = { id: string; title: string; published: string; thumbnail: string };
const unesc = (t: string) => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
/** 피드 대신 채널 동영상 페이지에서 최근 영상 (영상 번호·제목만, 올린 날짜는 없음) */
async function youtubePage(channelId: string): Promise<Video[]> {
  try {
    const html = await (await fetch(`https://www.youtube.com/channel/${channelId}/videos`, { headers: { 'Accept-Language': 'ko', 'User-Agent': 'Mozilla/5.0' } })).text();
    const out: Video[] = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(/"videoRenderer":\{"videoId":"([\w-]{11})"[\s\S]{0,1500}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/g)) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      let title = m[2];
      try { title = JSON.parse(`"${m[2]}"`); } catch { /* 그대로 */ }
      out.push({ id: m[1], title, published: '', thumbnail: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` });
      if (out.length >= 15) break;
    }
    return out;
  } catch { return []; }
}

async function youtube(db: SupabaseClient, channelUrl: string): Promise<{ videos: Video[] } | { error: string }> {
  const u = channelUrl.trim();
  if (!/^https:\/\/(www\.|m\.)?youtube\.com\/[@A-Za-z0-9_.\/-]+$/.test(u)) return { error: '유튜브 채널 주소가 맞지 않습니다.' };
  const { data: cache } = await db.from('app_settings').select('value').eq('key', 'youtube_cache').maybeSingle();
  const c = cache?.value as { url?: string; at?: number; channelId?: string; videos?: Video[] } | undefined;
  if (c?.url === u && c.videos?.length && Date.now() - (c.at ?? 0) < 3600000) return { videos: c.videos };
  try {
    let channelId = c?.url === u ? c.channelId : undefined;
    const direct = u.match(/\/channel\/(UC[\w-]{22})/);
    if (direct) channelId = direct[1];
    if (!channelId) {
      const page = await (await fetch(u, { headers: { 'Accept-Language': 'ko', 'User-Agent': 'Mozilla/5.0' } })).text();
      channelId = page.match(/"(?:externalId|channelId)":"(UC[\w-]{22})"/)?.[1] ?? page.match(/channel\/(UC[\w-]{22})/)?.[1];
    }
    if (!channelId) throw new Error('no channel id');
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    const xml = res.ok ? await res.text() : '';
    let videos: Video[] = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
      id: e.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] ?? '',
      title: unesc(e.match(/<title>([^<]*)<\/title>/)?.[1] ?? ''),
      published: e.match(/<published>([^<]+)<\/published>/)?.[1] ?? '',
      thumbnail: e.match(/<media:thumbnail url="([^"]+)"/)?.[1] ?? '',
    })).filter((v) => v.id);
    // 피드가 비면(유튜브가 가끔 빈 응답·오류를 줌) 채널의 동영상 페이지에서 목록을 읽는다
    if (!videos.length) videos = await youtubePage(channelId);
    // 그래도 비면 예전에 받아 둔 목록을 지키고(덮어쓰지 않음) 그것을 보여 준다
    if (!videos.length) {
      if (c?.videos?.length) return { videos: c.videos };
      return { error: '유튜브에서 영상 목록을 가져오지 못했습니다. 잠시 뒤 다시 열어 주세요.' };
    }
    await db.from('app_settings').upsert({ key: 'youtube_cache', value: { url: u, at: Date.now(), channelId, videos } });
    return { videos };
  } catch {
    if (c?.videos?.length) return { videos: c.videos };
    return { error: '유튜브에서 영상 목록을 가져오지 못했습니다.' };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = Deno.env.get('SUPABASE_URL')!;
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const input = await req.json().catch(() => ({}));
  const action = String(input.action ?? '');

  // 서버 예약 작업에서 오는 요청
  if (['deadline', 'feedback', 'daily-deadline', 'daily-feedback', 'chat', 'notice', 'notice-remind', 'inquiry-stale', 'timed', 'briefing', 'cafe', 'cafe-today', 'cafe-remind', 'feas-news'].includes(action)) {
    const expected = await secret(db, 'cron_secret');
    if (!expected || input.secret !== expected) return json({ error: 'forbidden' }, 403);

    if (action === 'deadline') {
      const week = currentWeek();
      const internal = await internalMemberIds(db);
      const { data: all } = await db.from('members').select('id, name, affiliation').eq('active', true).eq('is_ceo', false).eq('is_executive', false).eq('weekly_enabled', true).not('department_id', 'is', null);
      // 현장 직원과 부서원은 일일보고만 쓰므로 주간보고 알림에서 뺀다
      const members = (all ?? []).filter((m) => !internal.has(m.id) && m.affiliation !== 'site');
      // 쓴 사람: 부서 업무보고는 본인 칸, 현장 칸은 함께 쓴 사람 모두
      const { data: written } = await db.from('entries').select('kind, author_id, updated_by, writers').eq('week_id', week).neq('content', '');
      const done = new Set((written ?? []).flatMap((r) => (r.kind === 'dept' ? [r.author_id] : [r.updated_by, ...(r.writers ?? [])])));
      const targets = members.filter((m) => !done.has(m.id)).map((m) => m.id);
      const r = await send(db, targets, { title: '[주간보고] 작성 알림', body: '이번 주 보고가 아직 없습니다. 마감은 토요일 오전 10시입니다.', tag: `deadline-${week}` }, 'deadline');
      return json({ week, targets: targets.length, ...r });
    }

    // 평일 오후 6시: 그날 일일보고를 안 쓴 사람 (근무 상태 등록자는 반차 빼고 제외)
    if (action === 'daily-deadline') {
      const date = todayKst();
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (dow === 0 || dow === 6) return json({ date, skipped: 'weekend' });
      const [{ data: people }, { data: rep }, { data: ph }, { data: st }] = await Promise.all([
        db.from('members').select('id').eq('active', true).eq('is_ceo', false).eq('is_executive', false).eq('daily_enabled', true).not('department_id', 'is', null),
        db.from('daily_reports').select('author_id').eq('date', date).neq('content', ''),
        db.from('daily_photos').select('author_id').eq('date', date),
        db.from('day_status').select('member_id, kind').lte('start_date', date).gte('end_date', date),
      ]);
      const done = new Set([...(rep ?? []).map((r) => r.author_id), ...(ph ?? []).map((r) => r.author_id)]);
      const away = new Set((st ?? []).filter((x) => x.kind !== 'half').map((x) => x.member_id));
      const targets = (people ?? []).map((m) => m.id).filter((id) => !done.has(id) && !away.has(id));
      const r = await send(db, targets, { title: '[일일보고] 작성 알림', body: '오늘 일일보고를 아직 쓰지 않으셨습니다. 오늘 안에 써 주세요.', tag: `daily-${date}` }, 'daily-deadline');
      return json({ date, targets: targets.length, ...r });
    }

    // 채팅: 방 인원에게 (알림 끈 방·쉬는 시간은 빼되 @부르기와 안전 당부는 보낸다)
    if (action === 'chat') {
      const { data: m } = await db.from('chat_messages').select('id, room_id, author_id, text, attachments, mentions, safety, system').eq('id', input.messageId).maybeSingle();
      if (!m) return json({ error: 'not found' }, 404);
      const [{ data: room }, { data: mem }, { data: author }, { data: cfg }] = await Promise.all([
        db.from('chat_rooms').select('kind, name').eq('id', m.room_id).maybeSingle(),
        db.from('chat_room_members').select('member_id, muted').eq('room_id', m.room_id),
        db.from('members').select('name, title, is_ceo').eq('id', m.author_id).maybeSingle(),
        db.from('app_settings').select('value').eq('key', 'talk').maybeSingle(),
      ]);
      const mentions = new Set<string>(m.mentions ?? []);
      const urgent = (id: string) => m.safety || mentions.has(id);
      const quiet = inQuiet(cfg?.value?.quiet);
      const targets = (mem ?? []).filter((x) => x.member_id !== m.author_id)
        .filter((x) => urgent(x.member_id) || (!x.muted && !quiet && !m.system))
        .map((x) => x.member_id);
      const who = author?.is_ceo ? '대표님' : `${author?.name ?? ''} ${author?.title ?? ''}`.trim();
      const att = (m.attachments ?? []) as { kind: string }[];
      const body = plain(m.text) || (att.length ? (att[0].kind === 'image' ? '사진을 보냈습니다' : '파일을 보냈습니다') : '');
      const title = m.safety ? `[안전 당부] ${room?.name ?? ''}` : room?.kind === 'dm' ? who : `[${room?.name ?? '채팅'}] ${who}`;
      const r = await send(db, targets, { title, body, tag: `chat-${m.room_id}`, url: `?open=talk&room=${m.room_id}` }, 'chat');
      return json({ targets: targets.length, ...r });
    }

    // 전체 공지: 모든 직원 / 다시 알림: 아직 안 읽거나 확인 안 한 사람
    if (action === 'notice' || action === 'notice-remind') {
      const { data: n } = await db.from('notices').select('id, title, body, author_id, require_ack, urgent, audience').eq('id', input.noticeId).maybeSingle();
      if (!n) return json({ error: 'not found' }, 404);
      // 공지는 알림 쉬는 시간과 상관없이 언제든 보낸다
      const [{ data: people }, { data: reads }] = await Promise.all([
        db.from('members').select('id, affiliation').eq('active', true),
        db.from('notice_reads').select('member_id, read_at, ack_at').eq('notice_id', n.id),
      ]);
      const done = new Set((reads ?? []).filter((r) => (n.require_ack ? r.ack_at : r.read_at)).map((r) => r.member_id));
      const targets = (people ?? []).filter((p) => forAudience(n.audience, p)).map((p) => p.id).filter((id) => id !== n.author_id && (action === 'notice' || !done.has(id)));
      const title = `${n.urgent ? '[긴급] ' : action === 'notice-remind' ? '[공지 확인 요청] ' : '[공지] '}${plain(n.title)}`;
      const r = await send(db, targets, { title, body: n.require_ack ? `확인이 필요한 공지입니다. ${plain(n.body)}` : plain(n.body), tag: `notice-${n.id}`, url: '?open=notice' }, action);
      return json({ targets: targets.length, ...r });
    }

    // 매일 아침: 7일 넘게 진행 없는 문의를 담당자(없으면 문의방 인원)에게 (같은 문의는 7일에 한 번)
    if (action === 'inquiry-stale') {
      const cutoff = new Date(Date.now() - 7 * 86400000).toISOString();
      const { data: qs } = await db.from('inquiries').select('id, church, owner_id, last_activity_at, stale_notified_at')
        .in('stage', ['new', 'consult', 'visit', 'proposal']).lt('last_activity_at', cutoff);
      const due = (qs ?? []).filter((q) => !q.stale_notified_at || q.stale_notified_at < cutoff);
      if (!due.length) return json({ stale: 0 });
      const { data: room } = await db.from('chat_rooms').select('id').eq('kind', 'inquiry').maybeSingle();
      const { data: mem } = room ? await db.from('chat_room_members').select('member_id').eq('room_id', room.id) : { data: [] as { member_id: string }[] };
      let sent = 0;
      for (const q of due) {
        const days = Math.floor((Date.now() - Date.parse(q.last_activity_at)) / 86400000);
        const targets = q.owner_id ? [q.owner_id] : (mem ?? []).map((x) => x.member_id);
        const r = await send(db, targets, { title: '[문의] 진행이 멈춘 문의', body: `${q.church} · ${days}일째 진행이 없습니다. 상담 내용을 남기거나 단계를 바꿔 주세요.`, tag: `inquiry-${q.id}`, url: room ? `?open=talk&room=${room.id}` : undefined }, 'inquiry-stale');
        sent += r.sent;
        await db.from('inquiries').update({ stale_notified_at: new Date().toISOString() }).eq('id', q.id);
      }
      return json({ stale: due.length, sent });
    }

    // 5분마다(보낼 것이 있을 때만): 10분 지나도 확인 안 한 긴급 공지 한 번 더, 때가 된 메모 알림
    if (action === 'timed') {
      const now = Date.now();
      const out = { urgent: 0, memo: 0 };
      const { data: urg } = await db.from('notices').select('id, title, author_id, audience').eq('urgent', true).is('urgent_reminded_at', null)
        .lte('created_at', new Date(now - 10 * 60000).toISOString()).gt('created_at', new Date(now - 86400000).toISOString());
      if (urg?.length) {
        const { data: people } = await db.from('members').select('id, affiliation').eq('active', true);
        for (const n of urg) {
          // 먼저 표시해 두어 두 번 보내지 않는다
          const { data: claimed } = await db.from('notices').update({ urgent_reminded_at: new Date().toISOString() }).eq('id', n.id).is('urgent_reminded_at', null).select('id');
          if (!claimed?.length) continue;
          const { data: reads } = await db.from('notice_reads').select('member_id, ack_at').eq('notice_id', n.id);
          const done = new Set((reads ?? []).filter((r) => r.ack_at).map((r) => r.member_id));
          const targets = (people ?? []).filter((p) => forAudience(n.audience, p)).map((p) => p.id).filter((id) => id !== n.author_id && !done.has(id));
          const r = await send(db, targets, { title: `[긴급 · 다시 알림] ${plain(n.title)}`, body: '아직 확인하지 않은 긴급 공지가 있습니다. 열어서 확인을 눌러 주세요.', tag: `notice-${n.id}`, url: '?open=notice' }, 'urgent-remind');
          out.urgent += r.sent;
        }
      }
      const { data: due } = await db.from('memo_reminders').select('member_id, todo_id, remind_at, text').is('sent_at', null).lte('remind_at', new Date(now).toISOString()).limit(500);
      for (const m of due ?? []) {
        const { data: claimed } = await db.from('memo_reminders').update({ sent_at: new Date().toISOString() })
          .eq('member_id', m.member_id).eq('todo_id', m.todo_id).eq('remind_at', m.remind_at).is('sent_at', null).select('todo_id');
        if (!claimed?.length) continue;
        // 한참 지난 알림(서버가 멈췄던 경우 등)은 보내지 않고 처리만 한다
        if (now - Date.parse(m.remind_at) > 6 * 3600000) continue;
        const r = await send(db, [m.member_id], { title: '[내 메모] 할 일 알림', body: plain(m.text) || '할 일을 확인하세요.', tag: `memo-${m.todo_id}` }, 'memo');
        out.memo += r.sent;
      }
      return json(out);
    }

    // 사업성 검토 뉴스·법령: 지난 알림 뒤로 새로 모인 게 있으면, 사업성 검토를 볼 수 있는 사람(관리자 + 지정한 사람)에게
    if (action === 'feas-news') {
      const { data: st } = await db.from('app_settings').select('value').eq('key', 'news_status').maybeSingle();
      const since = (st?.value?.lastPushAt as string) ?? new Date(Date.now() - 86400_000).toISOString();
      const { data: all } = await db.from('feasibility_news').select('title, kind, topic').gt('created_at', since).order('published_at', { ascending: false }).limit(300);
      await db.from('app_settings').upsert({ key: 'news_status', value: { ...(st?.value ?? {}), lastPushAt: new Date().toISOString() }, updated_at: new Date().toISOString() });
      // 전 직원 뉴스: 관심 항목 아침 알림을 켠 사람에게, 그 사람의 관심 항목 새 소식만
      const { data: subs } = await db.from('members').select('id, dashboard').eq('active', true).filter('dashboard->>newsPush', 'eq', 'true');
      let personal = 0;
      for (const m of subs ?? []) {
        const want = (Array.isArray(m.dashboard?.newsTopics) ? m.dashboard.newsTopics : []) as string[];
        const mine = (all ?? []).filter((x) => x.topic && want.includes(x.topic));
        if (!mine.length) continue;
        await send(db, [m.id], { title: `[건설 뉴스] 관심 항목 새 소식 ${mine.length}건`, body: mine.slice(0, 2).map((x) => plain(x.title)).join(' / '), tag: 'news-mine', url: '?open=news' }, 'news');
        personal++;
      }
      // 사업성 검토 담당: 부동산·LH·법령 항목만 (예전처럼)
      const fresh = (all ?? []).filter((x) => !x.topic || ['realty', 'lh', 'law'].includes(x.topic));
      const n = fresh.length;
      if (!n) return json({ sent: 0, fresh: 0, personal });
      const { data: acc } = await db.from('app_settings').select('value').eq('key', 'feasibility_access').maybeSingle();
      const ids = ((acc?.value?.memberIds ?? []) as string[]);
      const { data: ms } = await db.from('members').select('id').eq('active', true).or(`is_admin.eq.true${ids.length ? `,id.in.(${ids.join(',')})` : ''}`);
      const laws = (fresh ?? []).filter((x) => x.kind === 'law').length;
      const r = await send(db, (ms ?? []).map((m) => m.id), {
        title: `[사업성] 새 소식 ${n}건${laws ? ` (법령 ${laws}건)` : ''}`,
        body: (fresh ?? []).slice(0, 2).map((x) => plain(x.title)).join(' / '),
        tag: 'feas-news', url: '?open=feasibility',
      }, 'feas-news');
      return json({ ...r, fresh: n, personal });
    }

    // 레이어스 창가석 예약: 신청·취소는 관리자·카페 담당에게, 확인·담당 취소는 신청한 직원에게, 전날 저녁 다시 알림
    if (action === 'cafe' || action === 'cafe-today' || action === 'cafe-remind') {
      const { data: st } = await db.from('app_settings').select('value').eq('key', 'cafe').maybeSingle();
      const { data: admins } = await db.from('members').select('id').eq('is_admin', true).eq('active', true);
      const staff = [...new Set([...((st?.value?.managerIds ?? []) as string[]), ...(admins ?? []).map((m) => m.id)])].filter(Boolean);
      const seat = String(st?.value?.seatLabel || '창가석');
      const day = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${'일월화수목금토'[d.getUTCDay()]})`; };
      const hm = (t: string) => String(t).slice(0, 5);
      const until = (t: string, m: number) => { const x = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) + m; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
      const kstDay = (plus: number) => new Date(Date.now() + 9 * 3600000 + plus * 86400000).toISOString().slice(0, 10);
      const names = async (ids: string[]) => {
        const { data: ms } = ids.length ? await db.from('members').select('id, name, title').in('id', ids) : { data: [] };
        return (id: string) => { const m = (ms ?? []).find((x) => x.id === id); return m ? `${m.name} ${m.title}`.trim() : '직원'; };
      };
      if (action === 'cafe-today') {
        const today = kstDay(0);
        const { data: rs } = await db.from('cafe_reservations').select('start_time, minutes, party, member_id, status').eq('date', today).neq('status', 'cancelled').eq('blocked', false).order('start_time');
        if (!rs?.length) return json({ today: 0 });
        const who = await names(rs.map((r) => r.member_id));
        const r = await send(db, ((st?.value?.managerIds ?? []) as string[]), {
          title: `[레이어스] 오늘 ${seat} 예약 ${rs.length}건`, body: rs.map((x) => `${hm(x.start_time)} ${who(x.member_id)} ${x.party}명${x.status === 'requested' ? '(확인 전)' : ''}`).join(' · '), tag: `cafe-today-${today}`, url: '?open=welfare',
        }, 'cafe-today');
        return json({ today: rs.length, ...r });
      }
      if (action === 'cafe-remind') {
        const tomorrow = kstDay(1);
        const { data: rs } = await db.from('cafe_reservations').select('id, start_time, minutes, party, member_id, status').eq('date', tomorrow).neq('status', 'cancelled').eq('blocked', false);
        let sent = 0;
        for (const x of rs ?? []) {
          const r = await send(db, [x.member_id], {
            title: `[레이어스] 내일 ${seat} 예약`, body: `${day(tomorrow)} ${hm(x.start_time)}~${until(hm(x.start_time), x.minutes)} · ${x.party}명${x.status === 'requested' ? ' · 아직 카페 확인 전입니다' : ''}. 못 오시면 미리 취소해 주세요.`, tag: `cafe-${x.id}`, url: '?open=welfare',
          }, 'cafe-remind');
          sent += r.sent;
        }
        // 내일 예약 중 아직 확인하지 않은 것은 담당에게
        const pending = (rs ?? []).filter((x) => x.status === 'requested').length;
        if (pending) await send(db, staff, { title: '[레이어스] 확인 안 한 내일 예약', body: `내일 ${seat} 예약 ${pending}건을 아직 확인하지 않았습니다.`, tag: `cafe-pending-${tomorrow}`, url: '?open=welfare' }, 'cafe-remind');
        return json({ tomorrow: (rs ?? []).length, sent });
      }
      const { data: c } = await db.from('cafe_reservations').select('id, date, start_time, minutes, party, memo, member_id').eq('id', input.id).maybeSingle();
      if (!c) return json({ error: 'not found' }, 404);
      const who = await names([c.member_id]);
      const when = `${day(c.date)} ${hm(c.start_time)}~${until(hm(c.start_time), c.minutes)}`;
      const line = `${when} ${seat} · ${who(c.member_id)} ${c.party}명${c.memo ? ` · ${plain(c.memo)}` : ''}`;
      if (input.event === 'confirmed') {
        const r = await send(db, [c.member_id], { title: '[레이어스] 예약이 완료되었습니다', body: `${when} ${seat} · ${c.party}명. 카페에서 직원 확인 후 임직원 혜택이 적용됩니다.`, tag: `cafe-${c.id}`, url: '?open=welfare' }, 'cafe');
        return json(r);
      }
      if (input.event === 'cancel-by-cafe') {
        const r = await send(db, [c.member_id], { title: '[레이어스] 예약이 취소되었습니다', body: `${when} ${seat} 예약을 카페에서 취소했습니다. 자세한 내용은 카페에 문의해 주세요.`, tag: `cafe-${c.id}`, url: '?open=welfare' }, 'cafe');
        return json(r);
      }
      const r = await send(db, staff.filter((id) => id !== c.member_id), {
        title: input.event === 'cancel' ? '[레이어스] 예약 취소' : '[레이어스] 새 예약 신청 · 확인해 주세요', body: line, tag: `cafe-${c.id}`, url: '?open=welfare',
      }, 'cafe');
      return json(r);
    }

    // 대표님 보고 시간 확정: 신청자와 같이 들어올 사람에게
    if (action === 'briefing') {
      const ids = Array.isArray(input.ids) ? input.ids.map(String) : [];
      const { data: bs } = ids.length ? await db.from('briefings').select('id, requester_id, with_ids, date, time, title, note, status').in('id', ids).eq('status', 'scheduled') : { data: [] };
      let sent = 0;
      for (const b of bs ?? []) {
        const d = new Date(`${b.date}T00:00:00Z`);
        const when = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${'일월화수목금토'[d.getUTCDay()]}) ${b.time}`;
        const r = await send(db, [b.requester_id, ...(b.with_ids ?? [])], {
          title: '[대표님 보고] 시간이 정해졌습니다', body: `${when} · ${plain(b.title)}${b.note ? ` · ${plain(b.note)}` : ''}`, tag: `briefing-${b.id}`,
        }, 'briefing');
        sent += r.sent;
      }
      return json({ briefings: (bs ?? []).length, sent });
    }

    if (action === 'daily-feedback') {
      const { data: c } = await db.from('daily_comments').select('id, date, member_id, author_id, content').eq('id', input.commentId).maybeSingle();
      if (!c) return json({ error: 'not found' }, 404);
      const { data: author } = await db.from('members').select('name, title, is_ceo').eq('id', c.author_id).maybeSingle();
      const who = author?.is_ceo ? '대표님' : `${author?.name ?? ''} ${author?.title ?? ''}`.trim();
      const [, m, d] = String(c.date).split('-');
      const r = await send(db, [c.member_id], { title: `[일일보고] ${who} 피드백 · ${Number(m)}/${Number(d)}`, body: plain(c.content), tag: `daily-feedback-${c.id}` }, 'daily-feedback');
      return json(r);
    }

    const { data: c } = await db.from('comments').select('id, entry_id, content, author_id').eq('id', input.commentId).maybeSingle();
    if (!c) return json({ error: 'not found' }, 404);
    const { data: e } = await db.from('entries').select('kind, site_id, department_id, author_id').eq('id', c.entry_id).maybeSingle();
    if (!e) return json({ error: 'not found' }, 404);
    let targets: string[] = [];
    let where = '부서 업무보고';
    if (e.kind === 'site') {
      const [{ data: people }, { data: site }] = await Promise.all([
        db.from('members').select('id').eq('active', true).eq('department_id', e.department_id),
        db.from('sites').select('name').eq('id', e.site_id).maybeSingle(),
      ]);
      targets = (people ?? []).map((m) => m.id);
      where = site?.name ?? '현장 보고';
    } else if (e.author_id) {
      targets = [e.author_id];
    }
    const text = plain(c.content);
    const { data: author } = await db.from('members').select('name, title, is_ceo').eq('id', c.author_id).maybeSingle();
    const who = author?.is_ceo ? '대표님 피드백' : `${author?.name ?? ''} ${author?.title ?? ''} 코멘트`.trim();
    const r = await send(db, targets, { title: `[주간보고] ${who} · ${where}`, body: text, tag: `feedback-${c.id}` }, 'feedback');
    return json(r);
  }

  // 화면에서 오는 요청: 로그인한 직원만
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth } = await caller.auth.getUser();
  if (!auth.user) return json({ error: '로그인이 필요합니다.' }, 401);
  const { data: me } = await db.from('members').select('id, active').eq('id', auth.user.id).maybeSingle();
  if (!me?.active) return json({ error: '사용할 수 없는 계정입니다.' }, 403);

  if (action === 'public-key') return json({ publicKey: (await vapid(db)).publicKey });
  if (action === 'youtube') return json(await youtube(db, String(input.url ?? '')));
  if (action === 'test') return json(await send(db, [me.id], { title: 'SD오피스 알림 시험', body: '이 기기에서 알림을 받을 수 있습니다 ✓', tag: 'test' }, 'test'));
  return json({ error: '알 수 없는 요청입니다.' }, 400);
});
