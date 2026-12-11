-- No more sweeping: sound files stay until removed by hand.
drop function if exists public.orphan_sounds();
drop function if exists public.forget_sounds(text[]);
