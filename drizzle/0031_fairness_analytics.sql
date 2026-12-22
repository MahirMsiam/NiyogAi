CREATE FUNCTION trust.university_key(name text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT btrim(regexp_replace(lower(normalize(name, NFC)), '[\s.,''"()&-]+', ' ', 'g'))
$$;--> statement-breakpoint
CREATE TABLE trust.district_divisions (
  district text PRIMARY KEY,
  division text NOT NULL CONSTRAINT district_divisions_division CHECK (division IN
    ('Barishal','Chattogram','Dhaka','Khulna','Mymensingh','Rajshahi','Rangpur','Sylhet'))
);--> statement-breakpoint
CREATE TABLE trust.university_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  name_key text GENERATED ALWAYS AS (trust.university_key(name)) STORED CONSTRAINT university_types_name_key_key UNIQUE,
  type text NOT NULL CONSTRAINT university_types_type CHECK (type IN
    ('public','private','national','foreign_other'))
);--> statement-breakpoint
CREATE VIEW trust.stage_outcomes AS
SELECT d.application_id, a.job_posting_id, d.stage,
  min(d.decided_at) AS entered_at,
  (array_agg(d.outcome ORDER BY d.decided_at, d.id) FILTER (WHERE d.outcome <> 'borderline'))[1] AS first_outcome,
  min(d.decided_at) FILTER (WHERE d.outcome <> 'borderline') AS outcome_at
FROM pipeline.decisions d
JOIN pipeline.applications a ON a.id = d.application_id
GROUP BY d.application_id, a.job_posting_id, d.stage;--> statement-breakpoint
CREATE VIEW trust.application_progress AS
SELECT a.id AS application_id, a.job_posting_id, a.status, a.submitted_at,
  min(d.decided_at) FILTER (WHERE d.stage = 'screening' AND d.outcome = 'advance') AS screening_passed_at,
  min(d.decided_at) FILTER (WHERE d.stage = 'assessment' AND d.outcome = 'advance') AS assessment_passed_at,
  min(d.decided_at) FILTER (WHERE d.stage = 'viva' AND d.outcome = 'selected') AS viva_passed_at,
  (SELECT min(o.approved_at) FROM onboarding.offers o WHERE o.application_id = a.id) AS offered_at
FROM pipeline.applications a
LEFT JOIN pipeline.decisions d ON d.application_id = a.id
GROUP BY a.id, a.job_posting_id;--> statement-breakpoint
CREATE VIEW trust.application_groups AS
SELECT a.id AS application_id,
  CASE WHEN c.gender IN ('female','male','other') THEN c.gender ELSE 'not_stated' END AS gender,
  coalesce(dd.division, 'unmapped') AS division,
  coalesce(ut.type, 'unmapped') AS university_type
FROM pipeline.applications a
JOIN pipeline.candidates c ON c.id = a.candidate_id
LEFT JOIN trust.district_divisions dd ON dd.district = c.district
LEFT JOIN trust.university_types ut ON ut.name_key = trust.university_key(c.university)
-- consent.v1 does not tell the candidate about this comparison (D12).
WHERE a.consent_version <> 'consent.v1';--> statement-breakpoint
CREATE VIEW trust.unmapped_universities AS
SELECT trust.university_key(c.university) AS name_key, min(btrim(c.university)) AS name
FROM pipeline.applications a
JOIN pipeline.candidates c ON c.id = a.candidate_id
LEFT JOIN trust.university_types ut ON ut.name_key = trust.university_key(c.university)
WHERE ut.id IS NULL AND trust.university_key(c.university) <> '' AND a.consent_version <> 'consent.v1'
GROUP BY 1;--> statement-breakpoint
-- One active pause per cause, so that one cause cannot hide the other.
DROP INDEX trust.decline_pauses_active_uq;--> statement-breakpoint
CREATE UNIQUE INDEX decline_pauses_active_uq ON trust.decline_pauses (job_posting_id, stage, reason)
  WHERE lifted_at IS NULL;--> statement-breakpoint
INSERT INTO trust.district_divisions (district, division) VALUES
  ('Barguna', 'Barishal'),
  ('Barishal', 'Barishal'),
  ('Bhola', 'Barishal'),
  ('Jhalokati', 'Barishal'),
  ('Patuakhali', 'Barishal'),
  ('Pirojpur', 'Barishal'),
  ('Bandarban', 'Chattogram'),
  ('Brahmanbaria', 'Chattogram'),
  ('Chandpur', 'Chattogram'),
  ('Chattogram', 'Chattogram'),
  ('Cox''s Bazar', 'Chattogram'),
  ('Cumilla', 'Chattogram'),
  ('Feni', 'Chattogram'),
  ('Khagrachhari', 'Chattogram'),
  ('Lakshmipur', 'Chattogram'),
  ('Noakhali', 'Chattogram'),
  ('Rangamati', 'Chattogram'),
  ('Dhaka', 'Dhaka'),
  ('Faridpur', 'Dhaka'),
  ('Gazipur', 'Dhaka'),
  ('Gopalganj', 'Dhaka'),
  ('Kishoreganj', 'Dhaka'),
  ('Madaripur', 'Dhaka'),
  ('Manikganj', 'Dhaka'),
  ('Munshiganj', 'Dhaka'),
  ('Narayanganj', 'Dhaka'),
  ('Narsingdi', 'Dhaka'),
  ('Rajbari', 'Dhaka'),
  ('Shariatpur', 'Dhaka'),
  ('Tangail', 'Dhaka'),
  ('Bagerhat', 'Khulna'),
  ('Chuadanga', 'Khulna'),
  ('Jashore', 'Khulna'),
  ('Jhenaidah', 'Khulna'),
  ('Khulna', 'Khulna'),
  ('Kushtia', 'Khulna'),
  ('Magura', 'Khulna'),
  ('Meherpur', 'Khulna'),
  ('Narail', 'Khulna'),
  ('Satkhira', 'Khulna'),
  ('Jamalpur', 'Mymensingh'),
  ('Mymensingh', 'Mymensingh'),
  ('Netrokona', 'Mymensingh'),
  ('Sherpur', 'Mymensingh'),
  ('Bogura', 'Rajshahi'),
  ('Chapai Nawabganj', 'Rajshahi'),
  ('Joypurhat', 'Rajshahi'),
  ('Naogaon', 'Rajshahi'),
  ('Natore', 'Rajshahi'),
  ('Pabna', 'Rajshahi'),
  ('Rajshahi', 'Rajshahi'),
  ('Sirajganj', 'Rajshahi'),
  ('Dinajpur', 'Rangpur'),
  ('Gaibandha', 'Rangpur'),
  ('Kurigram', 'Rangpur'),
  ('Lalmonirhat', 'Rangpur'),
  ('Nilphamari', 'Rangpur'),
  ('Panchagarh', 'Rangpur'),
  ('Rangpur', 'Rangpur'),
  ('Thakurgaon', 'Rangpur'),
  ('Habiganj', 'Sylhet'),
  ('Moulvibazar', 'Sylhet'),
  ('Sunamganj', 'Sylhet'),
  ('Sylhet', 'Sylhet');--> statement-breakpoint
-- Types come from general knowledge: NOT VERIFIED until HR checks them against the UGC list.
INSERT INTO trust.university_types (name, type) VALUES
  ('University of Dhaka', 'public'),
  ('Dhaka University', 'public'),
  ('ঢাকা বিশ্ববিদ্যালয়', 'public'),
  ('University of Rajshahi', 'public'),
  ('Rajshahi University', 'public'),
  ('রাজশাহী বিশ্ববিদ্যালয়', 'public'),
  ('University of Chittagong', 'public'),
  ('Chittagong University', 'public'),
  ('চট্টগ্রাম বিশ্ববিদ্যালয়', 'public'),
  ('Jahangirnagar University', 'public'),
  ('জাহাঙ্গীরনগর বিশ্ববিদ্যালয়', 'public'),
  ('Jagannath University', 'public'),
  ('জগন্নাথ বিশ্ববিদ্যালয়', 'public'),
  ('Khulna University', 'public'),
  ('খুলনা বিশ্ববিদ্যালয়', 'public'),
  ('Islamic University', 'public'),
  ('ইসলামী বিশ্ববিদ্যালয়', 'public'),
  ('Comilla University', 'public'),
  ('কুমিল্লা বিশ্ববিদ্যালয়', 'public'),
  ('University of Barishal', 'public'),
  ('বরিশাল বিশ্ববিদ্যালয়', 'public'),
  ('Begum Rokeya University', 'public'),
  ('বেগম রোকেয়া বিশ্ববিদ্যালয়', 'public'),
  ('National University', 'national'),
  ('জাতীয় বিশ্ববিদ্যালয়', 'national'),
  ('Bangladesh Open University', 'public'),
  ('বাংলাদেশ উন্মুক্ত বিশ্ববিদ্যালয়', 'public'),
  ('Bangladesh University of Engineering and Technology', 'public'),
  ('BUET', 'public'),
  ('বুয়েট', 'public'),
  ('Bangladesh Agricultural University', 'public'),
  ('বাংলাদেশ কৃষি বিশ্ববিদ্যালয়', 'public'),
  ('Shahjalal University of Science and Technology', 'public'),
  ('SUST', 'public'),
  ('শাহজালাল বিজ্ঞান ও প্রযুক্তি বিশ্ববিদ্যালয়', 'public'),
  ('Hajee Mohammad Danesh Science and Technology University', 'public'),
  ('HSTU', 'public'),
  ('Patuakhali Science and Technology University', 'public'),
  ('Noakhali Science and Technology University', 'public'),
  ('Jashore University of Science and Technology', 'public'),
  ('Mawlana Bhashani Science and Technology University', 'public'),
  ('Pabna University of Science and Technology', 'public'),
  ('Rajshahi University of Engineering and Technology', 'public'),
  ('RUET', 'public'),
  ('Khulna University of Engineering and Technology', 'public'),
  ('KUET', 'public'),
  ('Chittagong University of Engineering and Technology', 'public'),
  ('CUET', 'public'),
  ('North South University', 'private'),
  ('NSU', 'private'),
  ('BRAC University', 'private'),
  ('ব্র্যাক বিশ্ববিদ্যালয়', 'private'),
  ('East West University', 'private'),
  ('Independent University Bangladesh', 'private'),
  ('American International University-Bangladesh', 'private'),
  ('AIUB', 'private'),
  ('United International University', 'private'),
  ('Daffodil International University', 'private'),
  ('University of Asia Pacific', 'private'),
  ('Ahsanullah University of Science and Technology', 'private'),
  ('AUST', 'private'),
  ('Southeast University', 'private'),
  ('Stamford University Bangladesh', 'private'),
  ('University of Liberal Arts Bangladesh', 'private'),
  ('ULAB', 'private'),
  ('Green University of Bangladesh', 'private'),
  ('Northern University Bangladesh', 'private'),
  ('Primeasia University', 'private'),
  ('State University of Bangladesh', 'private'),
  ('University of Development Alternative', 'private'),
  ('World University of Bangladesh', 'private'),
  ('Gono Bishwabidyalay', 'private'),
  ('International Islamic University Chittagong', 'private'),
  ('Manarat International University', 'private'),
  ('Govt. Azizul Haque College', 'national'),
  ('Govt. Titumir College', 'national'),
  ('Rajshahi Govt. City College', 'national'),
  ('Govt. Brojomohun College', 'national');--> statement-breakpoint
REVOKE DELETE ON trust.district_divisions, trust.university_types FROM niyog_app;--> statement-breakpoint
REVOKE INSERT ON trust.district_divisions FROM niyog_app;
