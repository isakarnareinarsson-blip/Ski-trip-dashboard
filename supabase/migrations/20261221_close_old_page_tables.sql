-- The old public page is gone. Close its three tables to everyone outside; the rows are kept.
drop policy "trip open access" on public.bring_items;
drop policy "trip open access" on public.dinner_poll;
drop policy "trip open access" on public.duty_schedule;
revoke all on public.bring_items, public.dinner_poll, public.duty_schedule from anon, authenticated;
