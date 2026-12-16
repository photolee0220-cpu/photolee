import { useEffect, useRef, useState } from 'react';
import { Toggle } from '../components/ui';
import { KIND_COLOR, kindLabel, pyManwon, TRADE_KINDS, type Trade } from '../lib/market';
import { hasKakao, KakaoMap } from './KakaoMap';

/**
 * 사업지 + 주변 실거래 지도 (Leaflet, 필요할 때만 불러온다)
 *  · 배경: 브이월드 지도 (키가 있을 때) + 지적선(땅 경계) 겹쳐 보기
 *  · 키가 없으면(체험판) 배경 없이 상대 위치만 보여 준다
 *  · 색: 종류별 고정 순서 (색 대비가 낮은 칸은 범례·거래 표로 보완)
 */

export { KIND_COLOR };

/** 카카오맵 키가 있으면 카카오맵, 없거나 실패하면 브이월드 지도 */
export function SiteMap(props: { site: { lat: number; lng: number } | null; trades: Trade[]; mapKey: string | null; outline?: [number, number][] | null; radiusM?: number }) {
  const [kakaoFailed, setKakaoFailed] = useState(false);
  if (props.site && hasKakao() && !kakaoFailed) return <KakaoMap site={props.site} trades={props.trades} outline={props.outline} radiusM={props.radiusM} onFail={() => setKakaoFailed(true)} />;
  return <VworldMap {...props} />;
}

function VworldMap({ site, trades, mapKey, outline, radiusM }: { site: { lat: number; lng: number } | null; trades: Trade[]; mapKey: string | null; outline?: [number, number][] | null; radiusM?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [cadastral, setCadastral] = useState(true);
  const [err, setErr] = useState('');
  const points = trades.filter((t) => t.lat != null && t.lng != null);

  useEffect(() => {
    if (!box.current || !site) return;
    let map: import('leaflet').Map | null = null;
    let alive = true;
    void (async () => {
      try {
        const L = (await import('leaflet')).default;
        await import('leaflet/dist/leaflet.css');
        if (!alive || !box.current) return;
        map = L.map(box.current, { zoomControl: true, attributionControl: true, scrollWheelZoom: false }).setView([site.lat, site.lng], 16);
        if (mapKey) {
          L.tileLayer(`https://api.vworld.kr/req/wmts/1.0.0/${mapKey}/Base/{z}/{y}/{x}.png`, { maxZoom: 19, attribution: '© 브이월드' }).addTo(map);
          if (cadastral) {
            L.tileLayer.wms('https://api.vworld.kr/req/wms', {
              layers: 'lp_pa_cbnd_bubun', styles: 'lp_pa_cbnd_bubun_line', format: 'image/png', transparent: true, version: '1.3.0',
              key: mapKey, domain: location.hostname, maxZoom: 19, minZoom: 15,
            } as import('leaflet').WMSOptions).addTo(map);
          }
        }
        for (const t of points) {
          L.circleMarker([t.lat!, t.lng!], { radius: 6, color: '#ffffff', weight: 2, fillColor: KIND_COLOR[t.kind], fillOpacity: 0.95 })
            .bindTooltip(`${kindLabel(t.kind)} · ${t.ym} · ${t.name || t.jibun}<br>${t.areaM2}㎡ · ${t.priceManwon.toLocaleString('ko-KR')}만원 · 평당 ${Math.round(pyManwon(t)).toLocaleString('ko-KR')}만원`)
            .addTo(map);
        }
        if (outline && outline.length > 2) L.polygon(outline, { color: '#191919', weight: 2.5, fillOpacity: 0.12 }).addTo(map);
        if (site && radiusM && radiusM > 0) L.circle([site.lat, site.lng], { radius: radiusM, color: '#257de0', weight: 1.5, dashArray: '5 4', fillOpacity: 0.03 }).addTo(map);
        L.marker([site.lat, site.lng], {
          icon: L.divIcon({ className: '', html: '<div style="width:18px;height:18px;border-radius:4px;background:#191919;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }),
          zIndexOffset: 1000,
        }).bindTooltip('사업지', { permanent: true, direction: 'top', offset: [0, -10] }).addTo(map);
        const pts: [number, number][] = [[site.lat, site.lng], ...points.map((t) => [t.lat!, t.lng!] as [number, number]), ...(outline ?? [])];
        if (pts.length > 1) map.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 18 });
      } catch (e) { setErr(e instanceof Error ? e.message : '지도를 열지 못했습니다.'); }
    })();
    return () => { alive = false; map?.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site?.lat, site?.lng, trades, mapKey, cadastral, outline, radiusM]);

  if (!site) return <p className="text-[13px] text-ink-3">사업지 위치가 없어 지도를 그릴 수 없습니다.</p>;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-3 text-[12.5px]">
        <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-[3px] bg-[#191919] ring-2 ring-white" />사업지</span>
        {TRADE_KINDS.filter((k) => k.id !== 'land').map((k) => (
          <span key={k.id} className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-full ring-2 ring-white" style={{ background: KIND_COLOR[k.id] }} />{k.label}</span>
        ))}
        <span className="text-ink-3">· 지도에 {points.length}건 (토지는 지번이 가려져 빠짐)</span>
        <div className="flex-1" />
        {mapKey && <Toggle checked={cadastral} onChange={setCadastral} label="지적선" />}
      </div>
      <div ref={box} className={`h-[360px] w-full overflow-hidden rounded-lg border border-line ${mapKey ? '' : 'bg-[repeating-linear-gradient(0deg,transparent,transparent_39px,rgba(127,127,127,.15)_40px),repeating-linear-gradient(90deg,transparent,transparent_39px,rgba(127,127,127,.15)_40px)]'}`} />
      {!mapKey && <p className="mt-1.5 text-[12px] text-ink-3">체험판은 배경지도 없이 위치만 보여 줍니다. 실제 사이트에서는 브이월드 지도와 지적선(땅 경계)이 함께 나옵니다.</p>}
      {err && <p className="mt-1.5 text-[12px] text-danger">{err}</p>}
    </div>
  );
}
