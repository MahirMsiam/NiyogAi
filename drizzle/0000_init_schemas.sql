CREATE SCHEMA IF NOT EXISTS identity AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA identity TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA identity GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA identity GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS jobs AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA jobs TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA jobs GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA jobs GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS pipeline AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA pipeline TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA pipeline GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA pipeline GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS evaluation AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA evaluation TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA evaluation GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA evaluation GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS scheduling AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA scheduling TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA scheduling GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA scheduling GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS onboarding AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA onboarding TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA onboarding GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA onboarding GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS assistant AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA assistant TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA assistant GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA assistant GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS notify AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA notify TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA notify GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA notify GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS trust AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA trust TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA trust GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA trust GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS storage AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA storage TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA storage GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA storage GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS ai AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA ai TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA ai GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA ai GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS platform AUTHORIZATION niyog_migrator;--> statement-breakpoint
GRANT USAGE ON SCHEMA platform TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA platform GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA platform GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;
