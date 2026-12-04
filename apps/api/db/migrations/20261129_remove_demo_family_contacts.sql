-- Earlier builds could seed every account with two made-up trusted contacts ("Michael Coffie" and "Mom", example.com addresses). They are not real people and must not
-- appear in a production account. This removes exactly those two (matched on name, e-mail, role and status) and nothing else. Safe to run more than once.
DO $$
BEGIN
  IF to_regclass('public.family_contacts') IS NOT NULL THEN
    DELETE FROM family_contacts
     WHERE (name, email, role, status) IN (
       ('Michael Coffie', 'michael@example.com', 'trusted_contact', 'active'),
       ('Mom',            'mom@example.com',     'viewer',          'pending')
     );
  END IF;
END $$;
