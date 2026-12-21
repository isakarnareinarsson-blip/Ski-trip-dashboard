-- A shared location disappears 2 hours after sharing was started. Later position updates must not extend it.
create function trip.keep_location_expiry() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.expires_at > now() then new.expires_at := old.expires_at; end if;
  return new;
end $$;
revoke all on function trip.keep_location_expiry() from public, anon, authenticated;
create trigger keep_location_expiry before update on trip.locations for each row execute function trip.keep_location_expiry();
