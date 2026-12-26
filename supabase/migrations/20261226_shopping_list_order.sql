-- The top-up list can be put in any order, shared by everyone. New items have no position and come last.
alter table trip.outof add column pos int;

-- Adds one action and one sort rule to the two existing functions and leaves the rest, and who may call them, as is.
do $do$
declare def text; changed text;
begin
  def := pg_get_functiondef('public.trip_act(text, text, jsonb)'::regprocedure);
  changed := replace(def, $a$  when 'cabin.set' then$a$, $b$  when 'outof.order' then
    update trip.outof o set pos = x.n
    from (select e.id::bigint as id, min(e.n)::int as n from jsonb_array_elements_text(p->'ids') with ordinality as e(id, n) where e.n <= 300 group by 1) x
    where o.id = x.id;
  when 'cabin.set' then$b$);
  if changed = def then raise exception 'trip_act was not changed'; end if;
  execute changed;

  def := pg_get_functiondef('public.trip_state(text)'::regprocedure);
  changed := replace(def, 'to_jsonb(o) order by done, id)', 'to_jsonb(o) order by done, pos nulls last, id)');
  if changed = def then raise exception 'trip_state was not changed'; end if;
  execute changed;
end $do$;
