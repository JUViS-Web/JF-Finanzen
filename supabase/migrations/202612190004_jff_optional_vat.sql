-- Always calculate included VAT server-side from the gross amount.
create or replace function jff_private.calculate_vat_amount() returns trigger language plpgsql set search_path='' as $$
begin
 if new.vat_rate is null then new.vat_amount:=null;
 else new.vat_amount:=round(new.amount*new.vat_rate/(100+new.vat_rate),2);
 end if;
 return new;
end $$;
create trigger jff_transactions_calculate_vat before insert or update of amount,vat_rate on public.jff_transactions for each row execute function jff_private.calculate_vat_amount();
