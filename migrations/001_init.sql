-- MobiPOS PostgreSQL schema (translated from the final SQLite schema). Money and timestamps are BIGINT (PKR / epoch ms).
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS audit(id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,at BIGINT NOT NULL,user_id TEXT,user_name TEXT,action TEXT NOT NULL,detail TEXT);
CREATE TABLE IF NOT EXISTS branches(id TEXT PRIMARY KEY,name TEXT NOT NULL,parent_id TEXT REFERENCES branches(id), active BIGINT NOT NULL DEFAULT 1, address TEXT, phone TEXT, note TEXT, created_at BIGINT);
CREATE TABLE IF NOT EXISTS brand_versions(id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,at BIGINT NOT NULL,by TEXT,how TEXT,cfg TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS device_reports(device TEXT PRIMARY KEY,user_id TEXT,user_name TEXT,at BIGINT NOT NULL,pending BIGINT NOT NULL DEFAULT 0,failed BIGINT NOT NULL DEFAULT 0,oldest BIGINT,last_sync BIGINT,ua TEXT);
CREATE TABLE IF NOT EXISTS journal(seq BIGINT GENERATED ALWAYS AS IDENTITY,id TEXT PRIMARY KEY,at BIGINT NOT NULL,note TEXT,branch_id TEXT,user_id TEXT);
CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY,sku CITEXT NOT NULL UNIQUE,barcode TEXT NOT NULL UNIQUE,internal BIGINT NOT NULL DEFAULT 0,name TEXT NOT NULL,brand TEXT,model TEXT,cost BIGINT NOT NULL DEFAULT 0 CHECK(cost>=0),price BIGINT NOT NULL CHECK(price>0),wprice BIGINT NOT NULL DEFAULT 0,cond TEXT NOT NULL DEFAULT 'New',wm BIGINT NOT NULL DEFAULT 0,image TEXT,active BIGINT NOT NULL DEFAULT 1,created_at BIGINT);
CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY,cust TEXT NOT NULL,amt BIGINT NOT NULL,at BIGINT NOT NULL,branch_id TEXT, ikey TEXT);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stock_moves(id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,at BIGINT NOT NULL,product_id TEXT NOT NULL,branch_id TEXT NOT NULL,qty BIGINT NOT NULL,kind TEXT NOT NULL,ref TEXT,user_id TEXT);
CREATE TABLE IF NOT EXISTS support_grants(id TEXT PRIMARY KEY,reason TEXT,requested_by TEXT,requested_at BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',decided_by TEXT,decided_at BIGINT,expires_at BIGINT);
CREATE TABLE IF NOT EXISTS sync_issues(id TEXT PRIMARY KEY,ikey TEXT NOT NULL,at BIGINT NOT NULL,last_at BIGINT NOT NULL,attempts BIGINT NOT NULL DEFAULT 1,user_id TEXT,user_name TEXT,branch_id TEXT,client_at BIGINT,device TEXT,error TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',payload TEXT,resolved_by TEXT,resolved_at BIGINT,note TEXT);
CREATE TABLE IF NOT EXISTS transfers(id TEXT PRIMARY KEY,at BIGINT NOT NULL,device_id TEXT NOT NULL,imei TEXT NOT NULL,from_branch TEXT NOT NULL,to_branch TEXT NOT NULL,user_id TEXT);
CREATE TABLE IF NOT EXISTS devices(seq BIGINT GENERATED ALWAYS AS IDENTITY,id TEXT PRIMARY KEY,brand TEXT,model TEXT NOT NULL,storage TEXT,imei TEXT NOT NULL UNIQUE,imei2 TEXT UNIQUE,cost BIGINT NOT NULL CHECK(cost>=0),price BIGINT NOT NULL CHECK(price>=0),wprice BIGINT NOT NULL DEFAULT 0,cond TEXT,wm BIGINT NOT NULL DEFAULT 0,wt TEXT,supplier TEXT,branch_id TEXT NOT NULL REFERENCES branches(id),status TEXT NOT NULL DEFAULT 'in_stock' CHECK(status IN('in_stock','sold')),bought_at BIGINT NOT NULL,war TEXT, variant TEXT, ram TEXT, color TEXT, serial TEXT, notes TEXT, sstate TEXT NOT NULL DEFAULT 'ok', sinfo TEXT, inc BIGINT NOT NULL DEFAULT 0, miss TEXT, jposted BIGINT NOT NULL DEFAULT 1, pay_src BIGINT, rev BIGINT NOT NULL DEFAULT 0, hold BIGINT NOT NULL DEFAULT 0, ret_count BIGINT NOT NULL DEFAULT 0, created_by TEXT, barcode TEXT);
CREATE TABLE IF NOT EXISTS journal_lines(id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,journal_id TEXT NOT NULL REFERENCES journal(id),account BIGINT NOT NULL,dr BIGINT NOT NULL DEFAULT 0,cr BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sales(seq BIGINT GENERATED ALWAYS AS IDENTITY,id TEXT PRIMARY KEY,no TEXT NOT NULL UNIQUE,at BIGINT NOT NULL,cust TEXT,pay TEXT,total BIGINT NOT NULL,paid BIGINT NOT NULL,due BIGINT NOT NULL,disc BIGINT NOT NULL DEFAULT 0,ptype TEXT,branch_id TEXT NOT NULL REFERENCES branches(id),pays TEXT,user_id TEXT,idem_key TEXT UNIQUE, origin TEXT NOT NULL DEFAULT 'online', client_at BIGINT, synced_at BIGINT, device_ref TEXT, tax BIGINT NOT NULL DEFAULT 0, trate DOUBLE PRECISION NOT NULL DEFAULT 0, refs TEXT);
CREATE TABLE IF NOT EXISTS stock(product_id TEXT NOT NULL REFERENCES products(id),branch_id TEXT NOT NULL REFERENCES branches(id),qty BIGINT NOT NULL CHECK(qty>=0),PRIMARY KEY(product_id,branch_id));
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,username CITEXT NOT NULL UNIQUE,pass_hash TEXT NOT NULL,role TEXT NOT NULL,branch_id TEXT REFERENCES branches(id),active BIGINT NOT NULL DEFAULT 1, perms TEXT, phone TEXT, must_change BIGINT NOT NULL DEFAULT 0, created_at BIGINT, tv BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS attendance(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),branch_id TEXT NOT NULL REFERENCES branches(id),day TEXT NOT NULL,check_in BIGINT,check_out BIGINT,note TEXT,edited_by TEXT,edited_at BIGINT,UNIQUE(user_id,day));
CREATE TABLE IF NOT EXISTS device_hist(id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,device_id TEXT NOT NULL REFERENCES devices(id),at BIGINT NOT NULL,ev TEXT NOT NULL, uname TEXT);
CREATE TABLE IF NOT EXISTS sale_items(id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,sale_id TEXT NOT NULL REFERENCES sales(id),device_id TEXT NOT NULL REFERENCES devices(id),price BIGINT NOT NULL,list BIGINT NOT NULL,ret BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sale_lines(id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,sale_id TEXT NOT NULL REFERENCES sales(id),product_id TEXT NOT NULL REFERENCES products(id),qty BIGINT NOT NULL CHECK(qty>0),price BIGINT NOT NULL,list BIGINT NOT NULL,cost BIGINT NOT NULL,ret_qty BIGINT NOT NULL DEFAULT 0);

CREATE INDEX IF NOT EXISTS ix_att_branch ON attendance(branch_id,day);
CREATE INDEX IF NOT EXISTS ix_dev_branch ON devices(branch_id,status);
CREATE INDEX IF NOT EXISTS ix_dev_model ON devices(brand,model);
CREATE INDEX IF NOT EXISTS ix_dev_state ON devices(sstate,status,inc);
CREATE INDEX IF NOT EXISTS ix_jl ON journal_lines(journal_id);
CREATE INDEX IF NOT EXISTS ix_lines_sale ON sale_lines(sale_id);
CREATE INDEX IF NOT EXISTS ix_moves_p ON stock_moves(product_id,id);
CREATE INDEX IF NOT EXISTS ix_sales_branch ON sales(branch_id,at);
CREATE INDEX IF NOT EXISTS ix_si ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS ix_tr ON transfers(from_branch,to_branch);
CREATE UNIQUE INDEX IF NOT EXISTS ux_dev_barcode ON devices(barcode) WHERE barcode IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_dev_serial ON devices(serial) WHERE serial IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_rcp_key ON receipts(ikey) WHERE ikey IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_si_key ON sync_issues(ikey);

-- The acting role is set per transaction by the application (set_config('app.role', ..., true)); no shared mutable table.
CREATE OR REPLACE FUNCTION mp_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '%', TG_ARGV[0]; END $$;
CREATE OR REPLACE FUNCTION mp_branch_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF COALESCE(current_setting('app.role', true),'') NOT IN ('superadmin','system') THEN RAISE EXCEPTION 'Only the Super Admin can create or change branches'; END IF;
  RETURN COALESCE(NEW, OLD); END $$;
DROP TRIGGER IF EXISTS j_noupd ON journal; CREATE TRIGGER j_noupd BEFORE UPDATE ON journal FOR EACH ROW EXECUTE FUNCTION mp_append_only('journal is append-only');
DROP TRIGGER IF EXISTS j_nodel ON journal; CREATE TRIGGER j_nodel BEFORE DELETE ON journal FOR EACH ROW EXECUTE FUNCTION mp_append_only('journal is append-only');
DROP TRIGGER IF EXISTS jl_noupd ON journal_lines; CREATE TRIGGER jl_noupd BEFORE UPDATE ON journal_lines FOR EACH ROW EXECUTE FUNCTION mp_append_only('journal is append-only');
DROP TRIGGER IF EXISTS jl_nodel ON journal_lines; CREATE TRIGGER jl_nodel BEFORE DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION mp_append_only('journal is append-only');
DROP TRIGGER IF EXISTS a_noupd ON audit; CREATE TRIGGER a_noupd BEFORE UPDATE ON audit FOR EACH ROW EXECUTE FUNCTION mp_append_only('audit log is append-only');
DROP TRIGGER IF EXISTS a_nodel ON audit; CREATE TRIGGER a_nodel BEFORE DELETE ON audit FOR EACH ROW EXECUTE FUNCTION mp_append_only('audit log is append-only');
DROP TRIGGER IF EXISTS br_ins ON branches; CREATE TRIGGER br_ins BEFORE INSERT ON branches FOR EACH ROW EXECUTE FUNCTION mp_branch_guard();
DROP TRIGGER IF EXISTS br_upd ON branches; CREATE TRIGGER br_upd BEFORE UPDATE ON branches FOR EACH ROW EXECUTE FUNCTION mp_branch_guard();
DROP TRIGGER IF EXISTS br_del ON branches; CREATE TRIGGER br_del BEFORE DELETE ON branches FOR EACH ROW EXECUTE FUNCTION mp_branch_guard();

-- Login throttling lives in the database so every serverless instance enforces the same limits.
CREATE TABLE IF NOT EXISTS login_throttle(k TEXT PRIMARY KEY,n BIGINT NOT NULL DEFAULT 0,until_at BIGINT NOT NULL DEFAULT 0);
