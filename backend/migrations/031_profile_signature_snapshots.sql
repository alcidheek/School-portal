-- Current profile signature. Image bytes remain in private MinIO storage.
ALTER TABLE users
    ADD COLUMN signature_object_key TEXT,
    ADD CONSTRAINT users_signature_object_key_check
        CHECK (
            signature_object_key IS NULL
            OR length(btrim(signature_object_key)) > 0
        );

-- Independent archived objects captured by explicit signing actions.
-- Nullable columns preserve existing versions without inventing history.
ALTER TABLE class_result_versions
    ADD COLUMN class_teacher_signature_object_key TEXT,
    ADD COLUMN administrator_signature_object_key TEXT,
    ADD COLUMN class_teacher_signer_name_snapshot TEXT,
    ADD COLUMN administrator_signer_name_snapshot TEXT,
    ADD CONSTRAINT class_result_teacher_signature_check CHECK (
        class_teacher_signature_object_key IS NULL
        OR (
            length(btrim(class_teacher_signature_object_key)) > 0
            AND class_teacher_signed_by IS NOT NULL
            AND class_teacher_signed_at IS NOT NULL
            AND class_teacher_signer_name_snapshot IS NOT NULL
            AND length(btrim(class_teacher_signer_name_snapshot)) > 0
        )
    ),
    ADD CONSTRAINT class_result_administrator_signature_check CHECK (
        administrator_signature_object_key IS NULL
        OR (
            length(btrim(administrator_signature_object_key)) > 0
            AND admin_approved_by IS NOT NULL
            AND admin_approved_at IS NOT NULL
            AND administrator_signer_name_snapshot IS NOT NULL
            AND length(btrim(administrator_signer_name_snapshot)) > 0
        )
    );
