import { ChevronLeft, MessagesSquare } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Empty, IconButton, Spinner } from '../../components/ui';
import { useStore } from '../../state/store';
import { RoomList, RoomView } from './Chat';
import { NoticeList } from './Notices';
import { useTalk } from './useTalk';
import { onOpen, peekOpen, takeOpen } from '../../lib/deepLink';

function useDesktop() {
  const q = '(min-width: 1024px)';
  const [d, setD] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const h = () => setD(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return d;
}

/** 채팅: 카톡처럼 방 목록이 화면의 주인공. 공지는 목록 맨 위 한 줄, 자료실은 따로 메뉴 */
export function TalkPage() {
  const { setView } = useStore();
  const { data } = useTalk();
  const desktop = useDesktop();
  const [roomId, setRoomIdState] = useState<string | null>(() => peekOpen()?.room ?? null);
  const [notices, setNotices] = useState(() => peekOpen()?.tab === 'notice');
  const [jumpQuery, setJumpQuery] = useState<string | undefined>();
  const setRoomId = (id: string | null, query?: string) => { setRoomIdState(id); setJumpQuery(query); if (id) setNotices(false); };
  // 알림으로 들어온 요청은 여기서 꺼내 쓴다. 앱이 열린 채로 알림을 눌러도 그 방으로 간다
  useEffect(() => {
    const go = (r: ReturnType<typeof peekOpen>) => {
      if (r?.tab === 'docs') setView('library');
      else if (r?.tab === 'notice') { setRoomIdState(null); setNotices(true); }
      else if (r?.room) setRoomId(r.room);
    };
    go(takeOpen());
    return onOpen((r) => { takeOpen(); go(r); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (desktop && !roomId && !notices && data?.rooms.length) setRoomIdState(data.rooms[0].room.id);
  }, [desktop, roomId, notices, data]);
  if (!data) return <div className="flex justify-center py-20"><Spinner /></div>;

  const openNotices = () => { setRoomIdState(null); setNotices(true); };
  const list = <RoomList data={data} activeId={notices ? null : roomId} onOpen={(id, q) => setRoomId(id, q)} onNotices={openNotices} noticesActive={notices} />;
  const noticePanel = (onBack?: () => void) => (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <header className="flex items-center gap-1.5 border-b border-line bg-surface px-2 py-2">
        {onBack && <IconButton label="뒤로" onClick={onBack}><ChevronLeft size={22} /></IconButton>}
        <p className="ml-1 text-[15.5px] font-bold">전체 공지</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 scrollbar-thin sm:px-5"><NoticeList notices={data.notices} /></div>
    </div>
  );

  if (desktop) {
    return (
      <div className="mx-auto -mt-3 grid h-[calc(100dvh-5.5rem)] min-h-[560px] max-w-[1400px] grid-cols-[340px_1fr] overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
        <div className="min-h-0 border-r border-line">{list}</div>
        <div className="min-h-0">
          {notices ? noticePanel()
            : roomId && data.rooms.some((r) => r.room.id === roomId)
              ? <RoomView data={data} roomId={roomId} onRoom={(id) => setRoomId(id)} initialQuery={jumpQuery} />
              : <div className="flex h-full items-center justify-center"><Empty title="왼쪽에서 방을 고르세요" icon={<MessagesSquare size={22} />} /></div>}
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="-mx-4 -mt-6 h-[calc(100dvh-8.5rem)] min-h-[420px] overflow-hidden bg-surface sm:mx-0 sm:mt-0 sm:rounded-2xl sm:border sm:border-line">{list}</div>
      {notices && <div className="fixed inset-0 z-50 bg-bg" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>{noticePanel(() => setNotices(false))}</div>}
      {roomId && data.rooms.some((r) => r.room.id === roomId) && (
        <div className="fixed inset-0 z-50 bg-bg" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
          <RoomView data={data} roomId={roomId} onBack={() => setRoomId(null)} onRoom={(id) => setRoomId(id)} initialQuery={jumpQuery} />
        </div>
      )}
    </>
  );
}
