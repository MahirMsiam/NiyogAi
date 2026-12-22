-- trust.application_progress looks up offers per application; the only index there leaves out withdrawn offers.
CREATE INDEX offers_application_idx ON onboarding.offers (application_id);
