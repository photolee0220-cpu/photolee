import { Camera, Circle as CircleIcon, ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Segmented, Toggle } from '../components/ui';
import { kakaoJsKey } from '../lib/client';
import { KIND_COLOR, kindLabel, pyManwon, TRADE_KINDS, type Trade } from '../lib/market';

/**
 * 카카오맵 (키가 있을 때): 사업지 + 주변 실거래, [일반 | 스카이뷰] + 지적편집도(용도지역 색), 반경 원, 로드뷰 열기
 *  · 키는 config.js의 공개용 JavaScript 키 (등록한 사이트 주소에서만 작동)
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global { interface Window { kakao?: any } }

let sdk: Promise<any> | null = null;
function loadKakao(key: string): Promise<any> {
  if (window.kakao?.maps?.LatLng) return Promise.resolve(window.kakao);
  sdk ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false`;
    s.async = true;
    s.onload = () => window.kakao?.maps ? window.kakao.maps.load(() => resolve(window.kakao)) : reject(new Error('카카오맵을 불러오지 못했습니다.'));
    s.onerror = () => { sdk = null; reject(new Error('카카오맵을 불러오지 못했습니다. (키 또는 사이트 주소 등록 확인)')); };
    document.head.appendChild(s);
  });
  return sdk;
}

export const hasKakao = () => !!kakaoJsKey;

type MapKind = 'road' | 'sky';

/** 지도에 찍을 장소 (학교 등) */
export interface MapPlace { lat: number; lng: number; name: string; sub?: string; color: string }

export function KakaoMap({ site, trades, outline, outlines, places, placeLegend, radiusM, height = 380, onFail }: { site: { lat: number; lng: number }; trades: Trade[]; outline?: [number, number][] | null; outlines?: [number, number][][] | null; places?: MapPlace[]; placeLegend?: { label: string; color: string }[]; radiusM?: number; height?: number; onFail?(msg: string): void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const layers = useRef<{ circles: any[]; overlays: any[] }>({ circles: [], overlays: [] });
  const [kind, setKind] = useState<MapKind>('road');
  const [district, setDistrict] = useState(false);
  const [radius, setRadius] = useState(true);
  const [err, setErr] = useState('');
  const points = trades.filter((t) => t.lat != null && t.lng != null);

  // 지도 만들기 + 표시
  useEffect(() => {
    if (!box.current || !kakaoJsKey) return;
    let alive = true;
    loadKakao(kakaoJsKey).then((kakao) => {
      if (!alive || !box.current) return;
      const center = new kakao.maps.LatLng(site.lat, site.lng);
      const m = map.current ?? new kakao.maps.Map(box.current, { center, level: 4 });
      map.current = m;
      if (!m.__zoom) { m.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT); m.__zoom = true; }
      // 지우고 다시 그리기
      layers.current.circles.forEach((c) => c.setMap(null));
      layers.current.overlays.forEach((o) => o.setMap(null));
      layers.current = { circles: [], overlays: [] };
      const bounds = new kakao.maps.LatLngBounds();
      bounds.extend(center);
      let open: any = null;
      for (const t of points) {
        const pos = new kakao.maps.LatLng(t.lat, t.lng);
        bounds.extend(pos);
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.title = `${kindLabel(t.kind)} ${t.ym}`;
        dot.style.cssText = `width:14px;height:14px;border-radius:50%;background:${KIND_COLOR[t.kind]};border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.35);cursor:pointer;padding:0`;
        const card = document.createElement('div');
        card.style.cssText = 'background:#fff;color:#191919;border-radius:10px;padding:8px 10px;box-shadow:0 4px 14px rgba(0,0,0,.18);font:12.5px/1.45 Pretendard,sans-serif;min-width:170px;transform:translateY(-14px)';
        card.innerHTML = `<b>${kindLabel(t.kind)}</b> · ${t.ym}${t.day ? '-' + String(t.day).padStart(2, '0') : ''}<br>${(t.name || t.jibun).replace(/[<>&]/g, '')}<br>${t.areaM2}㎡ · <b>${t.priceManwon.toLocaleString('ko-KR')}만원</b><br>평당 ${Math.round(pyManwon(t)).toLocaleString('ko-KR')}만원${t.floor ? ` · ${t.floor}층` : ''}`;
        const info = new kakao.maps.CustomOverlay({ position: pos, content: card, yAnchor: 1.15, zIndex: 5 });
        dot.onclick = () => { open?.setMap(null); if (open === info) { open = null; return; } info.setMap(m); open = info; };
        const ov = new kakao.maps.CustomOverlay({ position: pos, content: dot, zIndex: 2 });
        ov.setMap(m);
        layers.current.overlays.push(ov, info);
      }
      for (const p of places ?? []) {
        const pos = new kakao.maps.LatLng(p.lat, p.lng);
        bounds.extend(pos);
        const tag = document.createElement('div');
        tag.textContent = p.name;
        tag.title = p.sub ? `${p.name} · ${p.sub}` : p.name;
        tag.style.cssText = `background:${p.color};color:#fff;font:700 11px Pretendard,sans-serif;padding:2px 6px;border-radius:6px;border:1.5px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.35);white-space:nowrap`;
        const ov = new kakao.maps.CustomOverlay({ position: pos, content: tag, yAnchor: 1.2, zIndex: 3 });
        ov.setMap(m);
        layers.current.overlays.push(ov);
      }
      for (const o of outlines ?? []) {
        if (o.length < 3) continue;
        const pg = new kakao.maps.Polygon({ path: o.map(([la, ln]) => new kakao.maps.LatLng(la, ln)), strokeWeight: 2, strokeColor: '#191919', strokeOpacity: 0.8, strokeStyle: 'shortdash', fillColor: '#191919', fillOpacity: 0.08 });
        pg.setMap(m);
        layers.current.circles.push(pg);
      }
      if (outline && outline.length > 2) {
        const pg = new kakao.maps.Polygon({ path: outline.map(([la, ln]) => new kakao.maps.LatLng(la, ln)), strokeWeight: 2.5, strokeColor: '#191919', strokeOpacity: 0.9, fillColor: '#191919', fillOpacity: 0.12 });
        pg.setMap(m);
        layers.current.circles.push(pg);
        outline.forEach(([la, ln]) => bounds.extend(new kakao.maps.LatLng(la, ln)));
      }
      const pin = document.createElement('div');
      pin.innerHTML = '<div style="background:#191919;color:#fff;font:700 12px Pretendard,sans-serif;padding:4px 8px;border-radius:8px;box-shadow:0 2px 6px rgba(0,0,0,.35);white-space:nowrap">사업지</div><div style="width:0;height:0;margin:0 auto;border:6px solid transparent;border-top-color:#191919"></div>';
      const siteOv = new kakao.maps.CustomOverlay({ position: center, content: pin, yAnchor: 1, zIndex: 10 });
      siteOv.setMap(m);
      layers.current.overlays.push(siteOv);
      if (radius) for (const r of radiusM && radiusM > 0 ? [radiusM] : [300, 500]) {
        const c = new kakao.maps.Circle({ center, radius: r, strokeWeight: 1.5, strokeColor: '#257de0', strokeOpacity: 0.8, strokeStyle: 'dash', fillColor: '#257de0', fillOpacity: r === 300 ? 0.05 : 0.02 });
        c.setMap(m);
        layers.current.circles.push(c);
      }
      if (points.length || places?.length || (outline && outline.length > 2)) m.setBounds(bounds, 40, 40, 40, 40); else m.setCenter(center);
    }).catch((e) => { const msg = e instanceof Error ? e.message : '카카오맵을 불러오지 못했습니다.'; setErr(msg); onFail?.(msg); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site.lat, site.lng, trades, radius, outline, outlines, places, radiusM]);

  // 지도 종류 · 지적편집도
  useEffect(() => {
    const k = window.kakao; const m = map.current;
    if (!k?.maps || !m) return;
    m.setMapTypeId(kind === 'sky' ? k.maps.MapTypeId.HYBRID : k.maps.MapTypeId.ROADMAP);
    if (district) m.addOverlayMapTypeId(k.maps.MapTypeId.USE_DISTRICT); else m.removeOverlayMapTypeId(k.maps.MapTypeId.USE_DISTRICT);
  }, [kind, district, err]);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[12.5px]">
        <Segmented<MapKind> value={kind} onChange={setKind} options={[{ id: 'road', label: '일반' }, { id: 'sky', label: '스카이뷰' }]} />
        <Toggle checked={district} onChange={setDistrict} label="지적편집도 (용도지역 색)" />
        <Toggle checked={radius} onChange={setRadius} label={<span className="inline-flex items-center gap-1"><CircleIcon size={12} />{radiusM && radiusM > 0 ? `반경 ${radiusM >= 1000 ? `${radiusM / 1000}km` : `${radiusM}m`}` : '반경 300·500m'}</span>} />
        <div className="flex-1" />
        <a href={`https://map.kakao.com/link/roadview/${site.lat},${site.lng}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-2.5 font-semibold hover:bg-sunken"><Camera size={14} />로드뷰<ExternalLink size={12} /></a>
        <a href={`https://map.kakao.com/link/map/사업지,${site.lat},${site.lng}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-2.5 font-semibold hover:bg-sunken">카카오맵에서 열기<ExternalLink size={12} /></a>
      </div>
      <div ref={box} className="w-full overflow-hidden rounded-lg border border-line bg-sunken" style={{ height }} />
      <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px] text-ink-3">
        <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-5 rounded-[3px] bg-[#191919]" />사업지{outline && outline.length > 2 ? ' (경계: 연속지적도, 참고용)' : ''}</span>
        {placeLegend?.map((k) => <span key={k.label} className="flex items-center gap-1.5"><span className="inline-block h-3 w-4 rounded-[3px] ring-2 ring-white" style={{ background: k.color }} />{k.label}</span>)}
        {trades.length > 0 && <>
          {TRADE_KINDS.filter((k) => k.id !== 'land' && k.id !== 'house').map((k) => <span key={k.id} className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-full ring-2 ring-white" style={{ background: KIND_COLOR[k.id] }} />{k.label}</span>)}
          <span>· 점을 누르면 거래 정보 · 토지·단독다가구 거래는 지번이 가려져 지도에 없음</span>
        </>}
      </div>
      {err && <p className="mt-1.5 text-[12px] text-danger">{err}</p>}
    </div>
  );
}
