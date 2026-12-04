-- Earlier builds filled any empty Activity Log with four made-up entries (a vault "Mom's iPhone 14", a SIM warning, ...). They are not real events and must not appear
-- in a production log. This removes exactly those four entries (matched on type, title, text and severity) and nothing else. Safe to run more than once.
DO $$
BEGIN
  IF to_regclass('public.mobile_activity_logs') IS NOT NULL THEN
    DELETE FROM mobile_activity_logs
     WHERE (type, title, description, severity) IN (
       ('device',   'Device registered',        'Mom''s iPhone 14 was added to the vault.',                  'info'),
       ('location', 'Location heartbeat',       'Device location signal synchronized successfully.',         'info'),
       ('warning',  'New SIM detected',         'Carrier/SIM metadata changed and was recorded for review.', 'warning'),
       ('file',     'Evidence report exported', 'Basic evidence timeline PDF was generated.',                'info')
     );
  END IF;
END $$;
