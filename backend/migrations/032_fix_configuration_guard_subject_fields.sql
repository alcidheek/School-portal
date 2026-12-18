-- The shared guard also runs on tables without subject_id.
-- JSON field access returns NULL when the field is absent.
DO $$
DECLARE
    current_definition TEXT;
    updated_definition TEXT;
BEGIN
    SELECT pg_get_functiondef(
        'result_configuration_guard()'::regprocedure
    ) INTO current_definition;

    IF position('NEW.subject_id' IN current_definition) = 0
       OR position('OLD.subject_id' IN current_definition) = 0 THEN
        RAISE EXCEPTION
            'Unexpected result_configuration_guard definition; review before migration';
    END IF;

    updated_definition := replace(
        current_definition,
        'NEW.subject_id',
        '(to_jsonb(NEW)->>''subject_id'')::uuid'
    );
    updated_definition := replace(
        updated_definition,
        'OLD.subject_id',
        '(to_jsonb(OLD)->>''subject_id'')::uuid'
    );

    EXECUTE updated_definition;
END;
$$;
