-- 사업성 검토: 키 설정 전 실패로 '위치 없음'이 잘못 보관된 것을 지운다 (다음 조회 때 다시 찾는다)
delete from public.geocode_cache where lat is null;
