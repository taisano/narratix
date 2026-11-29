-- 基本（無料）の出力を月30回 → 月15回に（作成は月15枚のまま）。何度流しても同じ結果。
alter table public.plan_settings alter column free_export_limit set default 15;
update public.plan_settings set free_export_limit = 15 where id;
