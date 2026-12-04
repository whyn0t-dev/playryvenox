-- Simulates the production schema as of May 2026 (before the CrazyGames migration).
-- DISPOSABLE TEST DATABASE ONLY: this drops the whole public schema.
DROP SCHEMA public CASCADE; CREATE SCHEMA public;
CREATE TABLE users (id UUID PRIMARY KEY, email VARCHAR(255) UNIQUE NOT NULL, username VARCHAR(100) UNIQUE NOT NULL, role VARCHAR(50), created_at TIMESTAMPTZ);
CREATE TABLE player_stats (id UUID PRIMARY KEY, user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  current_users FLOAT, total_users_generated FLOAT, click_power INTEGER, passive_income FLOAT, level INTEGER,
  last_calculated_at TIMESTAMPTZ, created_at TIMESTAMPTZ, last_daily_claim TIMESTAMPTZ, daily_streak INTEGER, total_daily_claims INTEGER);
CREATE TABLE upgrades (id VARCHAR(50) PRIMARY KEY, name VARCHAR(100) NOT NULL, type VARCHAR(20) NOT NULL, effect INTEGER NOT NULL, base_cost FLOAT NOT NULL, description VARCHAR(255), sort_order INTEGER);
CREATE TABLE player_upgrades (id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, upgrade_id VARCHAR(50) NOT NULL REFERENCES upgrades(id) ON DELETE CASCADE, level INTEGER);
CREATE UNIQUE INDEX idx_player_upgrade_user_upgrade ON player_upgrades(user_id, upgrade_id);
CREATE TABLE user_transfers (id UUID PRIMARY KEY, sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, amount_sent FLOAT NOT NULL, fee_amount FLOAT NOT NULL, amount_received FLOAT NOT NULL, created_at TIMESTAMPTZ NOT NULL);
CREATE TABLE base_buildings (user_id UUID NOT NULL REFERENCES users(id), grid_x INTEGER NOT NULL, grid_y INTEGER NOT NULL, building_type VARCHAR NOT NULL, level INTEGER NOT NULL, rotation INTEGER NOT NULL, created_at TIMESTAMP NOT NULL, PRIMARY KEY (user_id, grid_x, grid_y));
CREATE TABLE base_stats (user_id UUID PRIMARY KEY REFERENCES users(id), grid_width INTEGER, grid_height INTEGER, stored_users FLOAT, production_per_hour FLOAT, storage_capacity FLOAT, last_collected_at TIMESTAMP);
INSERT INTO upgrades VALUES ('landing_page','Landing Page','click',1,100,'+1 per click',1),('intern','Intern','passive',1,500,'+1/sec',6);
INSERT INTO users VALUES ('11111111-1111-1111-1111-111111111111','old@player.fr','OldPlayer','player',now());
INSERT INTO player_stats (id,user_id,current_users,total_users_generated,click_power,passive_income,level,last_calculated_at,created_at,daily_streak,total_daily_claims)
 VALUES (gen_random_uuid(),'11111111-1111-1111-1111-111111111111',5000000000,9000000000,2,1,1,now(),now(),0,0);
INSERT INTO player_upgrades VALUES (gen_random_uuid(),'11111111-1111-1111-1111-111111111111','landing_page',1),(gen_random_uuid(),'11111111-1111-1111-1111-111111111111','intern',1);
INSERT INTO base_buildings VALUES ('11111111-1111-1111-1111-111111111111',25,25,'core',1,0,now()),('11111111-1111-1111-1111-111111111111',3,3,'wall',1,0,now());
INSERT INTO base_stats VALUES ('11111111-1111-1111-1111-111111111111',50,50,0,0,1000,now());
