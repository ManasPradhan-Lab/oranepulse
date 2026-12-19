-- FRD Date becomes a real date (Manas 19 Dec). Additive: docOn is new; old free text in docDate is converted where it
-- reads as a date (day first, or a month and year = the 1st of that month) and then cleared; anything else is kept.
ALTER TABLE "Frd" ADD COLUMN "docOn" DATE;

DO $$
DECLARE
  r record;
  t text;
  d date;
  f text;
  fmts text[];
BEGIN
  FOR r IN SELECT id, btrim("docDate") AS s FROM "Frd" WHERE "docDate" IS NOT NULL AND btrim("docDate") <> '' LOOP
    t := regexp_replace(r.s, '[/.,]+', ' ', 'g');
    t := regexp_replace(btrim(t), '\s+', ' ', 'g');
    d := NULL;
    fmts := CASE
      WHEN t ~ '^\d{4}-\d{1,2}-\d{1,2}$' THEN ARRAY['YYYY-MM-DD']
      WHEN t ~ '^\d{1,2}[ -]\d{1,2}[ -]\d{4}$' THEN ARRAY['DD MM YYYY', 'DD-MM-YYYY']
      WHEN t ~ '^\d{1,2}[ -]\d{1,2}[ -]\d{2}$' THEN ARRAY['DD MM YY', 'DD-MM-YY']
      WHEN t ~* '^\d{1,2}[ -][a-z]{3,9}[ -]\d{4}$' THEN ARRAY['DD FMMonth YYYY', 'DD-FMMonth-YYYY', 'DD Mon YYYY', 'DD-Mon-YYYY']
      WHEN t ~* '^\d{1,2}[ -][a-z]{3,9}[ -]\d{2}$' THEN ARRAY['DD FMMonth YY', 'DD-FMMonth-YY', 'DD Mon YY', 'DD-Mon-YY']
      WHEN t ~* '^[a-z]{3,9}[ -]\d{4}$' THEN ARRAY['FMMonth YYYY', 'FMMonth-YYYY', 'Mon YYYY', 'Mon-YYYY']
      WHEN t ~* '^[a-z]{3,9}[ -]\d{2}$' THEN ARRAY['FMMonth YY', 'FMMonth-YY', 'Mon YY', 'Mon-YY']
      ELSE ARRAY[]::text[]
    END;
    FOREACH f IN ARRAY fmts LOOP
      BEGIN
        d := to_date(t, f);
        -- a year outside 1990-2100 means the text was not really a date
        IF d IS NOT NULL AND extract(year FROM d) BETWEEN 1990 AND 2100 THEN EXIT; END IF;
        d := NULL;
      EXCEPTION WHEN others THEN d := NULL;
      END;
    END LOOP;
    IF d IS NOT NULL THEN
      UPDATE "Frd" SET "docOn" = d, "docDate" = NULL WHERE id = r.id;
    END IF;
  END LOOP;
END $$;
