#!/bin/bash
# Checks the room's rules on a throwaway local Postgres: votes, joining, who may read what, the dot
# limits, and that the last migration can be undone. Never touches the live project.
# Needs Postgres installed (brew install postgresql). Run: npm run check:rules
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=$(mktemp -d /tmp/bt.XXXX)
trap 'pg_ctl -D "$DIR/pg" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
initdb -D "$DIR/pg" -U postgres -A trust >/dev/null
pg_ctl -D "$DIR/pg" -o "-k $DIR -c listen_addresses='' -c fsync=off" -l "$DIR/log" -w start >/dev/null
sql() { psql -h "$DIR" -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }

# Just enough of Supabase for the migrations to run.
sql <<'EOF'
create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid',true),'')::uuid $$;
create schema realtime; create table realtime.messages(extension text);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$ select current_setting('t.topic',true) $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean) returns void language sql as $$ select $$;
create schema storage; create table storage.buckets(id text,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text,created_at timestamptz default now()); alter table storage.objects enable row level security;
create function storage.foldername(n text) returns text[] language sql as $$ select (string_to_array(n,'/'))[1:2] $$;
create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text,name text);
EOF
for f in supabase/migrations/*.sql; do sql -1 -f "$f" >/dev/null || { echo "FAILED $f"; exit 1; }; done
LAST=$(ls supabase/migrations | tail -1)
sql -f "supabase/rollback/$LAST" >/dev/null && sql -1 -f "supabase/migrations/$LAST" >/dev/null && echo "ok   the last migration can be undone and redone"

sql 2>&1 <<'EOF' | sed 's/^NOTICE:  //' | tee "$DIR/out"
set client_min_messages = notice;
grant usage on schema public, private, auth, realtime, storage to authenticated;
grant select on storage.objects to authenticated; grant select, insert on realtime.messages to authenticated;
insert into auth.users select md5('u'||i)::uuid from generate_series(1,101) i;
create function pg_temp.be(i int) returns void language sql as $$ select set_config('t.uid', md5('u'||i)::uuid::text, false) $$;
create function pg_temp.t(name text, ok boolean, detail text default '') returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'ok  ' else 'FAIL' end, name || case when ok then '' else ': ' || coalesce(detail, 'null') end; end $$;
create function pg_temp.old(ago interval, who uuid default null) returns void language plpgsql as $$ begin
  set local session_replication_role = replica;
  update public.dots set moved_at = now() - ago where who is null or user_id = who;
  set local session_replication_role = origin;
end $$;
create function pg_temp.age(r uuid) returns void language sql as $$ update public.rooms set song_at = song_at - interval '2 minutes' where id = r $$;
do $$
declare r uuid; j jsonb; n int; m int; before double precision; room public.rooms;
begin
  perform pg_temp.be(1);
  select (x.room).id into r from join_room('ANY') x;
  perform pg_temp.t('joining makes the one room', (select count(*) = 1 from rooms where is_main));
  perform pg_temp.be(2);
  perform pg_temp.t('any link leads to it', (select (x.room).id = r and x.player_number = 2 from join_room('OLDX') x));
  for i in 3..5 loop perform pg_temp.be(i); perform join_room('X'); end loop;
  perform pg_temp.age(r);

  j := room_state(r);
  perform pg_temp.t('the home page counts everyone who played, once', (live_session()->>'played')::int = 5, live_session()::text);
  perform pg_temp.t('five people need three votes', (j->>'people')::int = 5 and (j->>'need')::int = 3, j::text);
  perform pg_temp.t('and share 150 dots, 30 each', (j->>'limit')::int = 30, j::text);
  perform pg_temp.be(1); j := vote(r, 'cumbia');
  perform pg_temp.t('one vote shows and changes nothing', j->'votes'->>'cumbia' = '1' and j->'song'->>'vibe' = 'house' and j->'mine' ? 'cumbia', j::text);
  j := vote(r, 'cumbia');
  perform pg_temp.t('voting again takes it back', j->'votes' = '{}', j::text);
  perform vote(r, 'cumbia'); j := vote(r, 'lofi');
  perform pg_temp.t('one person has one genre vote', j->'votes' = '{"lofi": 1}', j::text);
  perform vote(r, 'cumbia');
  perform pg_temp.be(2); perform vote(r, 'cumbia');
  select * into room from rooms where id = r; before := private.song_now(room, now() + interval '30 seconds');
  perform pg_temp.be(3); j := vote(r, 'cumbia');
  select * into room from rooms where id = r;
  perform pg_temp.t('half the room changes the genre', j->'song'->>'vibe' = 'cumbia' and j->'song'->>'from' = 'house' and j->'votes' = '{}', j::text);
  perform pg_temp.t('on a bar line, 4 to 7 seconds ahead', room.song_tick::numeric % 16 = 0 and room.song_at - now() between interval '4 seconds' and interval '7 seconds', (room.song_at - now())::text);
  perform pg_temp.t('the song does not jump', abs(private.song_now(room, room.song_at - interval '1 ms') - private.song_now(room, room.song_at + interval '1 ms')) < 0.05);
  perform pg_temp.t('and runs at the new tempo after', abs(private.song_now(room, room.song_at + interval '25 s') - private.song_now(room, room.song_at + interval '10 s') - 96) < 0.001);
  for i in 1..3 loop perform pg_temp.be(i); j := vote(r, 'ambient'); end loop;
  perform pg_temp.t('a second change waits for the first', j->'song'->>'vibe' = 'cumbia' and j->'votes'->>'ambient' = '3', j::text);
  perform pg_temp.age(r); j := room_state(r);
  perform pg_temp.t('then goes ahead by itself', j->'song'->>'vibe' = 'ambient', j::text);
  perform pg_temp.age(r);

  perform pg_temp.be(1); perform vote(r, 'lofi'); perform pg_temp.be(2); perform vote(r, 'lofi');
  update players set last_seen = now() - interval '5 minutes' where number = 5;
  j := room_state(r);
  perform pg_temp.t('someone leaving can tip the vote', j->'song'->>'vibe' = 'lofi', j::text);
  perform pg_temp.age(r); perform vote(r, 'house');
  update players set last_seen = now() - interval '5 minutes' where number = 2; perform pg_temp.be(1);
  perform pg_temp.t('votes of people who left do not count', room_state(r)->'votes' = '{}', room_state(r)::text);
  update players set last_seen = now(); delete from votes;

  -- Patient genre votes: the bar drops by one every 12 seconds a vote waits. No cooldown between changes.
  perform pg_temp.age(r);
  perform pg_temp.be(1); j := vote(r, 'synthwave');
  perform pg_temp.t('a lone vote waits', j->'song'->>'vibe' <> 'synthwave' and (j->'needs'->>'synthwave')::int = 3, j::text);
  perform pg_temp.t('and says when it will pass', (j->'due'->>'synthwave')::numeric between extract(epoch from now() + interval '23 seconds') * 1000 and extract(epoch from now() + interval '25 seconds') * 1000, j->>'due');
  update votes set voted_at = now() - interval '13 seconds'; j := room_state(r);
  perform pg_temp.t('after 12 seconds it needs one fewer', (j->'needs'->>'synthwave')::int = 2 and j->'song'->>'vibe' <> 'synthwave', j::text);
  update votes set voted_at = now() - interval '25 seconds'; j := room_state(r);
  perform pg_temp.t('after 24 seconds a lone vote wins', j->'song'->>'vibe' = 'synthwave', j::text);
  for i in 1..3 loop perform pg_temp.be(i); j := vote(r, 'lofi'); end loop;
  perform pg_temp.t('the next change waits only for the last one to land', j->'song'->>'vibe' = 'synthwave' and j->'votes'->>'lofi' = '3', j::text);
  update rooms set song_at = now() - interval '1 second' where id = r; j := room_state(r);
  perform pg_temp.t('then goes ahead at once', j->'song'->>'vibe' = 'lofi', j::text);
  perform pg_temp.age(r);
  perform pg_temp.be(1); perform vote(r, 'house'); perform pg_temp.be(2); perform vote(r, 'cumbia'); perform pg_temp.be(3); perform vote(r, 'cumbia');
  update votes set voted_at = now() - interval '61 seconds'; j := room_state(r);
  perform pg_temp.t('with two waiting, the most votes win', j->'song'->>'vibe' = 'cumbia', j::text);
  perform pg_temp.age(r);
  perform pg_temp.be(1); perform vote(r, 'house'); perform pg_temp.be(2); perform vote(r, 'ambient');
  update votes set voted_at = now() - interval '70 seconds' where choice = 'house';
  update votes set voted_at = now() - interval '65 seconds' where choice = 'ambient';
  j := room_state(r);
  perform pg_temp.t('a tie goes to the oldest vote', j->'song'->>'vibe' = 'house', j::text);
  perform pg_temp.age(r); delete from votes;

  for i in 1..3 loop perform pg_temp.be(i); insert into dots(room_id,user_id,x,y) values (r, auth.uid(), .5, .5); end loop;
  perform vote(r, 'clear'); perform pg_temp.be(1); j := vote(r, 'clear');
  perform pg_temp.t('two of five cannot clear', (select count(*) = 3 from dots) and j->'votes'->>'clear' = '2', j::text);
  update votes set voted_at = now() - interval '100 seconds'; j := room_state(r);
  perform pg_temp.t('clear all does not get easier with time', (select count(*) = 3 from dots), j::text);
  update votes set voted_at = now() - interval '3 minutes';
  perform pg_temp.be(2); j := vote(r, 'clear');
  perform pg_temp.t('old votes to clear are forgotten', j->'votes'->>'clear' = '1', j::text);
  perform pg_temp.be(1); perform vote(r, 'clear'); perform pg_temp.be(3); j := vote(r, 'clear');
  perform pg_temp.t('half the room clears the canvas', (select count(*) = 0 from dots) and j->>'cleared' is not null and j->'dots' = '[]', j::text);

  insert into dots(room_id,user_id,x,y) values (r, auth.uid(), .25, .75);
  j := room_state(r);
  perform pg_temp.t('dots say which are yours', j->'dots'->0->>1 = 'true', j::text);
  perform pg_temp.t('and whose they are, by player number', (j->'dots'->0->>5)::int = (select number from players where room_id = r and user_id = auth.uid()), j::text);
  perform pg_temp.t('unchanged dots are not sent again', room_state(r, j->>'key')->'dots' = 'null');
  begin perform vote(r, 'polka'); perform pg_temp.t('unknown genre is refused', false); exception when others then perform pg_temp.t('unknown genre is refused', sqlerrm = 'Unknown choice', sqlerrm); end;
  perform room_state(r, null, 0.25, 0.5); perform pg_temp.be(1); j := room_state(r);
  perform pg_temp.t('cursors reach the others', j->'cursors' = '[[3, 250, 500]]', j::text);
  perform pg_temp.be(3);
  perform pg_temp.t('but not yourself', room_state(r)->'cursors' = '[]');
  perform pg_temp.be(99);
  begin perform room_state(r); perform pg_temp.t('strangers see nothing', false); exception when others then perform pg_temp.t('strangers see nothing', sqlerrm = 'REMOVED_FROM_ROOM', sqlerrm); end;
  begin perform vote(r, 'clear'); perform pg_temp.t('strangers cannot vote', false); exception when others then perform pg_temp.t('strangers cannot vote', sqlerrm = 'REMOVED_FROM_ROOM', sqlerrm); end;

  delete from dots;
  for i in 1..50 loop perform pg_temp.be(i); perform join_room('x'); end loop;
  for k in 1..12 loop insert into dots(room_id,user_id,x,y) values (r, md5('u2')::uuid, .5, .5); end loop;
  perform pg_temp.t('with 50 people, 12 taps leave 3 dots', (select count(*) = 3 from dots));
  <<fill>> for k in 1..10 loop for i in 1..50 loop
    insert into dots(room_id,user_id,x,y) values (r, md5('u'||i)::uuid, random(), random());
    exit fill when (select thinning from rooms where id = r);
  end loop; end loop;
  perform pg_temp.t('thinning starts at 150 dots', (select count(*) = 150 from dots));
  perform room_state(r); select count(*) into n from dots; perform room_state(r); select count(*) into m from dots;
  perform pg_temp.t('thins 15 at a time, however many people look', n = 135 and m = 135, n || ' ' || m);
  for k in 1..60 loop update rooms set thinned_at = now() - interval '1.1 seconds' where id = r; perform room_state(r); end loop;
  perform pg_temp.t('and stops at 50', (select count(*) = 50 from dots) and not (select thinning from rooms where id = r), (select count(*)::text from dots));

  -- The tide back to 25.
  delete from dots; update rooms set tide_at = null where id = r;
  for i in 1..10 loop for k in 1..3 loop insert into dots(room_id,user_id,x,y) values (r, md5('u'||i)::uuid, random(), random()); end loop; end loop;
  perform room_state(r);
  perform pg_temp.t('young dots stay', (select count(*) = 30 from dots));
  perform pg_temp.old(interval '3 minutes');
  j := room_state(r);
  perform pg_temp.t('above 25, a dot 2 minutes old goes', (select count(*) = 29 from dots));
  perform room_state(r);
  perform pg_temp.t('one every 3 seconds, however many people look', (select count(*) = 29 from dots));
  for k in 1..10 loop update rooms set tide_at = now() - interval '4 seconds' where id = r; perform room_state(r); end loop;
  perform pg_temp.t('and it stops at 25', (select count(*) = 25 from dots), (select count(*)::text from dots));

  insert into dots(room_id,user_id,x,y) values (r, md5('u20')::uuid, .5, .5);
  perform pg_temp.old(interval '3 minutes');
  update dots set moved_at = now() where user_id = md5('u20')::uuid;
  perform pg_temp.t('nobody keeps a dot young by writing its clock', (select moved_at < now() - interval '1 minute' from dots where user_id = md5('u20')::uuid));
  update dots set x = .6 where user_id = md5('u20')::uuid;
  update rooms set tide_at = null where id = r; perform room_state(r);
  perform pg_temp.t('moving a dot starts its clock again', (select count(*) = 25 from dots) and exists (select 1 from dots where user_id = md5('u20')::uuid));

  insert into clips(id, room_id, user_id, storage_path, melodic, shared) values (md5('tide')::uuid, r, md5('u21')::uuid, r || '/u21/t.wav', true, true);
  insert into dots(room_id,user_id,x,y,clip_id) values (r, md5('u21')::uuid, .3, .3, md5('tide')::uuid);
  perform pg_temp.old(interval '3 minutes');
  perform pg_temp.old(interval '4 minutes', md5('u21')::uuid);
  update rooms set tide_at = null where id = r; perform room_state(r);
  perform pg_temp.t('a recorded sound lasts 5 minutes', (select count(*) = 25 from dots) and exists (select 1 from dots where clip_id = md5('tide')::uuid));

  insert into dots(room_id,user_id,x,y) values (r, md5('u22')::uuid, .4, .4);
  perform pg_temp.old(interval '1 minute');
  perform pg_temp.old(interval '110 seconds', md5('u22')::uuid);
  j := room_state(r);
  perform pg_temp.t('screens hear which dot goes next', j->'fading' = jsonb_build_array((select id from dots where user_id = md5('u22')::uuid)), j->>'fading');
  delete from dots where user_id = md5('u22')::uuid;
  delete from dots where id in (select id from dots where clip_id is null order by seq limit 10);
  perform pg_temp.old(interval '6 minutes', md5('u21')::uuid);
  update rooms set tide_at = null where id = r; perform room_state(r);
  perform pg_temp.t('a recorded sound goes after 5 minutes, even below 25', (select count(*) = 14 from dots) and not exists (select 1 from dots where clip_id = md5('tide')::uuid), (select count(*)::text from dots));
  update rooms set tide_at = null where id = r; perform room_state(r);
  perform pg_temp.t('but plain dots stay below 25', (select count(*) = 14 from dots));
  delete from clips where id = md5('tide')::uuid;
end $$;

-- As a real signed-in person, with row level security on.
select id as r from rooms where is_main \gset
insert into clips(id, room_id, user_id, storage_path, melodic, shared) values
  (md5('new')::uuid, :'r', md5('u2')::uuid, :'r' || '/u2/new.wav', true, true),
  (md5('old')::uuid, :'r', md5('u2')::uuid, :'r' || '/u2/old.wav', true, false),
  (md5('off')::uuid, :'r', md5('u2')::uuid, :'r' || '/u2/off.wav', true, true);
insert into dots(room_id, user_id, x, y, clip_id) values (:'r', md5('u2')::uuid, .1, .1, md5('new')::uuid), (:'r', md5('u2')::uuid, .2, .1, md5('old')::uuid);
insert into storage.objects select 'voice-clips', storage_path from clips;
\o /dev/null
select pg_temp.be(3), set_config('t.r', :'r', false);
\o
set role authenticated;
do $$ declare r uuid := current_setting('t.r')::uuid; n int; begin
  raise notice '% others hear new sounds on the canvas, and only those', case when (select string_agg(name, ',') from storage.objects) like '%/new.wav' and (select count(*) from clips) = 1 then 'ok  ' else 'FAIL' end;
  update dots set x = 0.9 where user_id <> auth.uid(); get diagnostics n = row_count;
  raise notice '% nobody moves another person''s dots', case when n = 0 then 'ok  ' else 'FAIL' end;
  delete from dots where user_id <> auth.uid(); get diagnostics n = row_count;
  raise notice '% or removes them', case when n = 0 then 'ok  ' else 'FAIL' end;
  begin perform 1 from votes; raise notice 'FAIL votes are private'; exception when insufficient_privilege then raise notice 'ok   votes are private'; end;
  begin update rooms set vibe = 'lofi'; get diagnostics n = row_count; raise notice '% nobody sets the genre alone', case when n = 0 then 'ok  ' else 'FAIL' end; exception when insufficient_privilege then raise notice 'ok   nobody sets the genre alone'; end;
  begin perform clear_board(r); raise notice 'FAIL nobody clears alone'; exception when others then raise notice 'ok   nobody clears alone'; end;
  perform set_config('t.topic', 'peers:' || r, false); insert into realtime.messages values ('broadcast');
  raise notice '% players talk to each other', case when (select count(*) from realtime.messages) = 1 then 'ok  ' else 'FAIL' end;
end $$;
EOF
sql <<'EOF' 2>&1 | tee -a "$DIR/out" | grep -E "ok|FAIL"
-- The hourly sweep finds sound files no dot plays, once they are an hour old, and nobody else can ask.
reset role;
insert into storage.objects values ('voice-clips', 'swept/old.wav', now() - interval '2 hours'), ('voice-clips', 'swept/new.wav', now());
select case when array_agg(path) = '{swept/old.wav}' then 'ok   the sweep finds old sounds nobody plays' else 'FAIL the sweep finds ' || array_agg(path)::text end
  from public.orphan_sounds() where path like 'swept/%';
set role authenticated;
do $$ begin perform public.orphan_sounds(); raise notice 'FAIL players can run the sweep';
exception when insufficient_privilege then raise notice 'ok   players cannot run the sweep'; end $$;
EOF
! grep -qE "FAIL|ERROR" "$DIR/out" && echo "All good"
