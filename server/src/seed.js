import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { createPool, migrate, closePool } from "./db.js";

const db = createPool();
await migrate(db.pool);

const users = [
  { id:"00000000-0000-0000-0000-000000000001", name:"مالك النظام", phone:"01000000001", role:"owner", password:"Owner@12345" },
  { id:"00000000-0000-0000-0000-000000000002", name:"منى علي", phone:"01000000002", role:"employee", password:"Employee@123" },
  { id:"00000000-0000-0000-0000-000000000003", name:"أحمد محمود", phone:"01000000003", role:"driver", password:"Driver@12345" },
  { id:"00000000-0000-0000-0000-000000000004", name:"سارة أحمد", phone:"01000000004", role:"rider", password:"Rider@12345" }
];

for (const user of users) {
  const hash = await bcrypt.hash(user.password, 12);
  await db.pool.query(
    `INSERT INTO users(id,name,phone,password_hash,role,active,approved,national_id)
     VALUES($1,$2,$3,$4,$5,true,true,$6)
     ON CONFLICT(phone) DO UPDATE SET name=EXCLUDED.name, role=EXCLUDED.role, active=true, approved=true`,
    [user.id,user.name,user.phone,hash,user.role,user.role==="rider"?"":`${user.role}-test-national-id`]
  );
}

const vehicles = [
  ["00000000-0000-0000-0000-000000000101","سيارة","سيدان","سد 421",4,3,15,5,0],
  ["00000000-0000-0000-0000-000000000102","ميكروباص","14 راكب","م ب 108",14,10,35,9,0],
  ["00000000-0000-0000-0000-000000000103","موتوسيكل","توصيلة فردية","د ن 782",1,1,10,3,0],
  ["00000000-0000-0000-0000-000000000104","اسكوتر كهربائي","تنقل قصير","س ك 021",1,0,8,2.5,0]
];
for (const v of vehicles) {
  await db.pool.query(
    `INSERT INTO vehicles(id,type,model,plate,max_passengers,baggage_capacity,start_price,km_price,extra_fees,status)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'available')
     ON CONFLICT(plate) DO UPDATE SET model=EXCLUDED.model,status='available'`,
    v
  );
}

console.log("Seed accounts:");
for (const user of users) console.log(`  ${user.role}: ${user.phone} / ${user.password}`);
await closePool(db);
