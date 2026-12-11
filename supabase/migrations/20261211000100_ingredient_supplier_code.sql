-- THE SUPPLIER'S OWN PRODUCT CODE FOR AN INGREDIENT.
--
-- Shop receipts print a product code before each item ("340814 SS BABY
-- POTATO" at Aldi). The invoice scanner learns it the first time a line is
-- saved against an ingredient, and every later receipt from that supplier
-- matches on the code before trying the name — the name can print differently,
-- or be read slightly wrong; the shop's own code for the pack does not change.
--
-- One code per ingredient, belonging to the ingredient's supplier_id. Unique
-- per kitchen and supplier, so one code can never point at two ingredients.

alter table ingredients add column if not exists supplier_code text;

create unique index if not exists ingredients_supplier_code
  on ingredients (kitchen_id, supplier_id, supplier_code)
  where supplier_code is not null and supplier_id is not null;
