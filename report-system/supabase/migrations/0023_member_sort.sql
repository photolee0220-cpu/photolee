-- 같은 부서 안 사람 순서 (관리자가 정한다). 대시보드·부서 보고·일일보고·함께 보는 부서가 모두 이 순서를 따른다
-- 처음에는 지금 화면 순서(부서 안 이름순)로 채운다. 0은 '정하지 않음'(맨 뒤)
alter table public.members add column if not exists sort int not null default 0;
update public.members m set sort = x.rn
from (select id, row_number() over (partition by department_id order by name) as rn from public.members) x
where x.id = m.id and m.sort = 0;
