-- ===========================================================================
-- Staff Auto-Referrals, Quotation Referral Attribution & Follow-Ups Unique Index
-- Idempotent migration registered in src/config/db.ts initializeDatabase().
-- ===========================================================================

-- 1. Follow-ups unique partial index preventing duplicate links per lead_followup_id
CREATE UNIQUE INDEX IF NOT EXISTS uq_follow_ups_lead_followup
    ON follow_ups (lead_followup_id)
    WHERE lead_followup_id IS NOT NULL AND is_deleted = FALSE;

-- 2. Referrals <-> Staff Members link column and partial unique index
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS staff_member_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS uq_referrals_org_staff
    ON referrals (organization_id, staff_member_id)
    WHERE staff_member_id IS NOT NULL AND is_deleted = FALSE;

-- 3. Quotations referral attribution columns & index
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS source_type VARCHAR(20) NOT NULL DEFAULT 'lead_source';
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS referral_id UUID;
ALTER TABLE quotations ALTER COLUMN lead_source_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quotations_referral
    ON quotations (organization_id, referral_id)
    WHERE referral_id IS NOT NULL;

-- 4. Safe isolated backfill for legacy ms timestamps & missing follow_ups rows
DO $$
DECLARE
    rec RECORD;
    v_last_num INTEGER;
    v_code VARCHAR(50);
    v_now BIGINT := FLOOR(EXTRACT(EPOCH FROM NOW()))::BIGINT;
    v_channel VARCHAR(30);
    v_products TEXT;
BEGIN
    UPDATE lead_followups
    SET scheduled_at = FLOOR(scheduled_at / 1000)::BIGINT
    WHERE scheduled_at > 99999999999;

    UPDATE leads
    SET next_follow_up_at = FLOOR(next_follow_up_at / 1000)::BIGINT
    WHERE next_follow_up_at IS NOT NULL AND next_follow_up_at > 99999999999;

    UPDATE follow_ups
    SET scheduled_at = FLOOR(scheduled_at / 1000)::BIGINT
    WHERE scheduled_at > 99999999999;

    FOR rec IN
        SELECT
            lf.lead_followup_id, lf.organization_id, lf.lead_id,
            lf.follow_up_type_id, lf.scheduled_at, lf.status,
            lf.outcome_notes, lf.completed_at, lf.created_by,
            lf.created_date, lf.updated_date,
            l.customer_name, l.phone, l.address, l.initial_note, l.converted_customer_id
        FROM lead_followups lf
        JOIN leads l ON l.lead_id = lf.lead_id AND l.is_deleted = FALSE
        WHERE NOT EXISTS (
            SELECT 1 FROM follow_ups f
            WHERE f.lead_followup_id = lf.lead_followup_id AND f.is_deleted = FALSE
        )
        ORDER BY lf.organization_id, lf.created_date, lf.lead_followup_id
    LOOP
        INSERT INTO organization_code_sequences (
            organization_id, master_table, code_prefix, last_number, created_date, updated_date
        ) VALUES (
            rec.organization_id, 'follow_ups', 'FU', 0, v_now, v_now
        ) ON CONFLICT (organization_id, master_table) DO NOTHING;

        SELECT last_number INTO v_last_num
        FROM organization_code_sequences
        WHERE organization_id = rec.organization_id AND master_table = 'follow_ups'
        FOR UPDATE;

        v_last_num := COALESCE(v_last_num, 0) + 1;
        UPDATE organization_code_sequences
        SET last_number = v_last_num, updated_date = v_now
        WHERE organization_id = rec.organization_id AND master_table = 'follow_ups';
        v_code := 'FU' || LPAD(v_last_num::TEXT, 5, '0');

        SELECT CASE
            WHEN LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%whatsapp%' THEN 'WhatsApp'
            WHEN LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%email%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%mail%' THEN 'Email'
            WHEN LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%in-person%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%in person%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%visit%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%meeting%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%demo%' THEN 'In-person'
            ELSE 'Call'
        END INTO v_channel
        FROM follow_up_types ft
        WHERE ft.follow_up_type_id = rec.follow_up_type_id;
        v_channel := COALESCE(v_channel, 'Call');

        SELECT STRING_AGG(
            CASE WHEN lp.quantity > 1 THEN p.name || ' x' || lp.quantity::TEXT ELSE p.name END,
            ', ' ORDER BY lp.created_date
        ) INTO v_products
        FROM lead_products lp
        JOIN products p ON p.product_id = lp.product_id
        WHERE lp.organization_id = rec.organization_id AND lp.lead_id = rec.lead_id;

        INSERT INTO follow_ups (
            organization_id, code, source_type, lead_id, lead_followup_id,
            customer_id, converted_lead_id, contact_name, phone, product_interest,
            address, channel, scheduled_at, status, notes, outcome, completed_at,
            is_deleted, created_by, updated_by, created_date, updated_date
        ) VALUES (
            rec.organization_id, v_code, 'lead', rec.lead_id, rec.lead_followup_id,
            rec.converted_customer_id, NULL, rec.customer_name, rec.phone,
            COALESCE(NULLIF(TRIM(v_products), ''), 'General Inquiry'),
            NULLIF(TRIM(rec.address), ''), v_channel, rec.scheduled_at, rec.status,
            rec.initial_note, rec.outcome_notes, rec.completed_at,
            FALSE, rec.created_by, rec.created_by, rec.created_date, rec.updated_date
        ) ON CONFLICT DO NOTHING;
    END LOOP;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'follow_ups backfill skipped: %', SQLERRM;
END $$;

-- 5. Safe isolated backfill linking/creating referrals for all existing staff_members
DO $$
DECLARE
    rec RECORD;
    v_existing_id UUID;
    v_last_num INTEGER;
    v_code VARCHAR(50);
    v_category VARCHAR(50);
    v_phone VARCHAR(20);
    v_now BIGINT := FLOOR(EXTRACT(EPOCH FROM NOW()))::BIGINT;
BEGIN
    FOR rec IN
        SELECT
            s.staff_member_id, s.organization_id, s.name, s.phone,
            s.email, s.residential_address, s.staff_type, s.is_active,
            s.created_by, s.created_date, s.updated_date
        FROM staff_members s
        WHERE s.is_deleted = FALSE
          AND NOT EXISTS (
              SELECT 1 FROM referrals r
              WHERE r.organization_id = s.organization_id
                AND r.staff_member_id = s.staff_member_id
                AND r.is_deleted = FALSE
          )
        ORDER BY s.organization_id, s.created_date, s.staff_member_id
    LOOP
        v_category := CASE
            WHEN LOWER(COALESCE(rec.staff_type, '')) LIKE '%field%'
              OR LOWER(COALESCE(rec.staff_type, '')) LIKE '%tech%' THEN 'Technician'
            ELSE 'Employee'
        END;
        v_phone := RIGHT(REGEXP_REPLACE(COALESCE(rec.phone, ''), '[^0-9]', '', 'g'), 10);
        IF v_phone IS NULL OR v_phone = '' THEN
            v_phone := COALESCE(NULLIF(TRIM(rec.phone), ''), '0000000000');
        END IF;

        SELECT r.referral_id INTO v_existing_id
        FROM referrals r
        WHERE r.organization_id = rec.organization_id
          AND r.is_deleted = FALSE
          AND r.staff_member_id IS NULL
          AND RIGHT(REGEXP_REPLACE(COALESCE(r.phone, ''), '[^0-9]', '', 'g'), 10) = v_phone
        LIMIT 1;

        IF v_existing_id IS NOT NULL THEN
            UPDATE referrals
            SET staff_member_id = rec.staff_member_id,
                referral_category = v_category,
                status = CASE WHEN rec.is_active THEN 'Active' ELSE 'Inactive' END,
                updated_date = v_now
            WHERE referral_id = v_existing_id;
        ELSE
            INSERT INTO organization_code_sequences (
                organization_id, master_table, code_prefix, last_number, created_date, updated_date
            ) VALUES (
                rec.organization_id, 'referrals', 'REF', 0, v_now, v_now
            ) ON CONFLICT (organization_id, master_table) DO NOTHING;

            SELECT last_number INTO v_last_num
            FROM organization_code_sequences
            WHERE organization_id = rec.organization_id AND master_table = 'referrals'
            FOR UPDATE;

            v_last_num := COALESCE(v_last_num, 0) + 1;
            UPDATE organization_code_sequences
            SET last_number = v_last_num, updated_date = v_now
            WHERE organization_id = rec.organization_id AND master_table = 'referrals';
            v_code := 'REF' || LPAD(v_last_num::TEXT, 5, '0');

            INSERT INTO referrals (
                organization_id, code, name, company_name, referral_category,
                phone, email, address, city, state, status, remarks,
                staff_member_id, is_deleted, created_by, updated_by, created_date, updated_date
            ) VALUES (
                rec.organization_id, v_code, rec.name, NULL, v_category,
                v_phone, NULLIF(TRIM(rec.email), ''), NULLIF(TRIM(rec.residential_address), ''),
                NULL, NULL, CASE WHEN rec.is_active THEN 'Active' ELSE 'Inactive' END,
                'Auto-created from staff profile',
                rec.staff_member_id, FALSE, rec.created_by, rec.created_by,
                COALESCE(rec.created_date, v_now), COALESCE(rec.updated_date, v_now)
            ) ON CONFLICT DO NOTHING;
        END IF;
    END LOOP;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'staff referrals backfill skipped: %', SQLERRM;
END $$;

-- 6. Safe isolated backfill linking auto-created quotation leads to their quotation referral
DO $$
BEGIN
    UPDATE leads l
    SET source_type = 'referral',
        referral_id = q.referral_id,
        lead_source_id = NULL
    FROM quotations q
    WHERE q.lead_id = l.lead_id
      AND q.is_deleted = FALSE
      AND q.referral_id IS NOT NULL
      AND l.is_deleted = FALSE
      AND l.referral_id IS NULL;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'quotation lead referral backfill skipped: %', SQLERRM;
END $$;
