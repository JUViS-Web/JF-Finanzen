-- Secure booking workflow: server-side validation, unique receipt numbering and four-eyes review.
alter table public.jff_transactions add column approval_note text;
create table public.jff_receipt_counters(organization_id uuid not null references public.jf_platform_organizations(id) on delete restrict,fiscal_year_id uuid not null,next_number bigint not null default 1,primary key(organization_id,fiscal_year_id),foreign key(organization_id,fiscal_year_id) references public.jff_fiscal_years(organization_id,id) on delete restrict);
alter table public.jff_receipt_counters enable row level security;
create policy jff_receipt_counter_read on public.jff_receipt_counters for select to authenticated using(jff_private.can_access_organization(organization_id));
grant select on public.jff_receipt_counters to authenticated;
revoke insert,update,delete on public.jff_transactions from authenticated;
grant select on public.jff_transactions to authenticated;
create or replace function public.jff_save_draft(p_transaction_id uuid,p_fiscal_year_id uuid,p_account_id uuid,p_category_id uuid,p_transaction_type text,p_booking_date date,p_amount numeric,p_description text,p_counterparty text default null,p_vat_rate numeric default null,p_vat_amount numeric default null,p_notes text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_tx public.jff_transactions%rowtype; v_number bigint; v_receipt text; v_year text;
begin
 v_org:=jff_private.current_organization_id();
 if v_org is null then raise exception 'Kein berechtigter Organisationszugriff.'; end if;
 if p_transaction_type not in('income','expense') or p_amount is null or p_amount<=0 or coalesce(trim(p_description),'')='' then raise exception 'Buchungsdaten sind unvollständig.'; end if;
 if p_vat_rate is not null and p_vat_rate not in(0,7,19) then raise exception 'Ungültiger Umsatzsteuersatz.'; end if;
 if not exists(select 1 from public.jff_fiscal_years f where f.id=p_fiscal_year_id and f.organization_id=v_org and f.status='open' and p_booking_date between f.start_date and f.end_date) then raise exception 'Geschäftsjahr ist nicht offen oder Buchungsdatum liegt außerhalb.'; end if;
 if not exists(select 1 from public.jff_accounts a where a.id=p_account_id and a.organization_id=v_org and a.is_active) then raise exception 'Konto nicht gefunden oder inaktiv.'; end if;
 if p_category_id is not null and not exists(select 1 from public.jff_categories c where c.id=p_category_id and c.organization_id=v_org and c.direction=p_transaction_type and c.is_active) then raise exception 'Kategorie ungültig.'; end if;
 if p_transaction_id is not null then
  select * into v_tx from public.jff_transactions t where t.id=p_transaction_id and t.organization_id=v_org for update;
  if not found or v_tx.status<>'draft' or v_tx.created_by<>(select auth.uid()) then raise exception 'Nur eigene Entwürfe können bearbeitet werden.'; end if;
  update public.jff_transactions set fiscal_year_id=p_fiscal_year_id,account_id=p_account_id,category_id=p_category_id,transaction_type=p_transaction_type,booking_date=p_booking_date,amount=p_amount,description=trim(p_description),counterparty=p_counterparty,vat_rate=p_vat_rate,vat_amount=p_vat_amount,notes=p_notes,updated_at=now() where id=p_transaction_id;
  return p_transaction_id;
 end if;
 insert into public.jff_receipt_counters(organization_id,fiscal_year_id,next_number) values(v_org,p_fiscal_year_id,2)
 on conflict(organization_id,fiscal_year_id) do update set next_number=public.jff_receipt_counters.next_number+1
 returning next_number-1 into v_number;
 select to_char(start_date,'YYYY') into v_year from public.jff_fiscal_years where id=p_fiscal_year_id and organization_id=v_org;
 v_receipt:=v_year||'-'||lpad(v_number::text,4,'0');
 insert into public.jff_transactions(organization_id,fiscal_year_id,account_id,category_id,receipt_number,transaction_type,booking_date,amount,description,counterparty,vat_rate,vat_amount,notes,created_by)
 values(v_org,p_fiscal_year_id,p_account_id,p_category_id,v_receipt,p_transaction_type,p_booking_date,p_amount,trim(p_description),p_counterparty,p_vat_rate,p_vat_amount,p_notes,(select auth.uid()))
 returning id into v_tx.id;
 return v_tx.id;
end $$;
create or replace function public.jff_submit_transaction(p_transaction_id uuid)
returns text language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_tx public.jff_transactions%rowtype; v_require boolean;
begin
 v_org:=jff_private.current_organization_id();
 if v_org is null then raise exception 'Kein berechtigter Organisationszugriff.'; end if;
 select * into v_tx from public.jff_transactions where id=p_transaction_id and organization_id=v_org for update;
 if not found or v_tx.status<>'draft' or v_tx.created_by<>(select auth.uid()) then raise exception 'Nur eigene Entwürfe können eingereicht werden.'; end if;
 select coalesce(s.require_second_approval,false) into v_require from public.jff_settings s where s.organization_id=v_org;
 if coalesce(v_require,false) then update public.jff_transactions set status='pending_approval',updated_at=now() where id=p_transaction_id; return 'pending_approval';
 else update public.jff_transactions set status='booked',approved_by=(select auth.uid()),approved_at=now(),booked_at=now(),updated_at=now() where id=p_transaction_id; return 'booked'; end if;
end $$;
create or replace function public.jff_review_transaction(p_transaction_id uuid,p_approve boolean,p_note text default null)
returns text language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_tx public.jff_transactions%rowtype;
begin
 v_org:=jff_private.current_organization_id();
 if v_org is null then raise exception 'Kein berechtigter Organisationszugriff.'; end if;
 select * into v_tx from public.jff_transactions where id=p_transaction_id and organization_id=v_org for update;
 if not found or v_tx.status<>'pending_approval' then raise exception 'Buchung wartet nicht auf Freigabe.'; end if;
 if v_tx.created_by=(select auth.uid()) then raise exception 'Eigene Buchungen dürfen nicht selbst freigegeben werden.'; end if;
 if p_approve then update public.jff_transactions set status='booked',approved_by=(select auth.uid()),approved_at=now(),booked_at=now(),approval_note=null,updated_at=now() where id=p_transaction_id; return 'booked';
 else update public.jff_transactions set status='draft',approved_by=(select auth.uid()),approved_at=now(),approval_note=coalesce(p_note,'Zur Überarbeitung zurückgegeben.'),updated_at=now() where id=p_transaction_id; return 'rejected'; end if;
end $$;
create or replace function public.jff_cancel_transaction(p_transaction_id uuid,p_reason text default null)
returns void language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_tx public.jff_transactions%rowtype;
begin
 v_org:=jff_private.current_organization_id();
 if v_org is null then raise exception 'Kein berechtigter Organisationszugriff.'; end if;
 select * into v_tx from public.jff_transactions where id=p_transaction_id and organization_id=v_org for update;
 if not found or v_tx.status='cancelled' then raise exception 'Buchung nicht gefunden oder bereits storniert.'; end if;
 update public.jff_transactions set status='cancelled',cancelled_by=(select auth.uid()),cancelled_at=now(),approval_note=coalesce(p_reason,approval_note),updated_at=now() where id=p_transaction_id;
end $$;
create or replace function jff_private.log_transaction_change() returns trigger language plpgsql security definer set search_path='' as $$
declare act text;
begin
 if tg_op='INSERT' then insert into public.jff_transaction_history(organization_id,transaction_id,action,new_values,actor_id) values(new.organization_id,new.id,'created',to_jsonb(new),(select auth.uid())); return new;
 elsif tg_op='UPDATE' then
  act:=case when old.status is distinct from new.status then case when old.status='pending_approval' and new.status='draft' then 'rejected' when new.status='pending_approval' then 'submitted' when new.status='booked' then 'approved' when new.status='cancelled' then 'cancelled' else 'updated' end else 'updated' end;
  insert into public.jff_transaction_history(organization_id,transaction_id,action,old_values,new_values,actor_id) values(new.organization_id,new.id,act,to_jsonb(old),to_jsonb(new),(select auth.uid())); return new;
 end if; return null;
end $$;
revoke all on function public.jff_save_draft(uuid,uuid,uuid,uuid,text,date,numeric,text,text,numeric,numeric,text) from public;
revoke all on function public.jff_submit_transaction(uuid) from public;
revoke all on function public.jff_review_transaction(uuid,boolean,text) from public;
revoke all on function public.jff_cancel_transaction(uuid,text) from public;
grant execute on function public.jff_save_draft(uuid,uuid,uuid,uuid,text,date,numeric,text,text,numeric,numeric,text) to authenticated;
grant execute on function public.jff_submit_transaction(uuid) to authenticated;
grant execute on function public.jff_review_transaction(uuid,boolean,text) to authenticated;
grant execute on function public.jff_cancel_transaction(uuid,text) to authenticated;
