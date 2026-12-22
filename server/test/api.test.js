import test from "node:test";
import assert from "node:assert/strict";
import { createPool, migrate, closePool } from "../src/db.js";
import { createApp } from "../src/app.js";

async function withApp(run) {
  const db=createPool({inMemory:true});
  await migrate(db.pool);
  await seed(db.pool);
  const app=createApp(db.pool,{jwtSecret:"test-secret",corsOrigin:"*"});
  const server=app.listen(0);
  await new Promise(resolve=>server.once("listening",resolve));
  const port=server.address().port;
  try { await run({base:`http://127.0.0.1:${port}`,pool:db.pool}); }
  finally { await new Promise(resolve=>server.close(resolve)); await closePool(db); }
}

async function seed(pool) {
  await pool.query(`INSERT INTO users(id,name,phone,password_hash,role,active,approved) VALUES
    ('00000000-0000-0000-0000-000000000001','مالك','01000000001','$2b$12$invalid','owner',true,true),
    ('00000000-0000-0000-0000-000000000002','موظف','01000000002','$2b$12$invalid','employee',true,true),
    ('00000000-0000-0000-0000-000000000003','سائق','01000000003','$2b$12$invalid','driver',true,true),
    ('00000000-0000-0000-0000-000000000004','راكب','01000000004','$2b$12$invalid','rider',true,true)`);
  await pool.query(`INSERT INTO vehicles(id,type,model,plate,max_passengers,baggage_capacity,start_price,km_price,extra_fees,status)
    VALUES('00000000-0000-0000-0000-000000000101','سيارة','سيدان','س ع د 421',4,3,15,5,0,'available')`);
}

async function login(base,phone,password) {
  if(password){} // seed password hash is intentionally invalid; tests use a separate token
  const { default:jwt }=await import("jsonwebtoken");
  const role=phone==="01000000001"?"owner":phone==="01000000002"?"employee":phone==="01000000003"?"driver":"rider";
  const id=phone==="01000000001"?"00000000-0000-0000-0000-000000000001":phone==="01000000002"?"00000000-0000-0000-0000-000000000002":phone==="01000000003"?"00000000-0000-0000-0000-000000000003":"00000000-0000-0000-0000-000000000004";
  return jwt.sign({sub:id,role,name:"Test"}, "test-secret",{expiresIn:"1h"});
}

test("trip creation is idempotent and quote uses 250 percent", async()=>{
  await withApp(async({base})=>{
    const ownerToken=await login(base,"01000000001");
    const headers={"Authorization":`Bearer ${ownerToken}`,"Content-Type":"application/json"};
    const quote=await fetch(`${base}/api/trips/quote`,{method:"POST",headers,body:JSON.stringify({distance_km:10,vehicle_type:"سيارة",bag_count:1,bag_type:"medium",return_trip:true})});
    assert.equal(quote.status,200);
    const quoteData=await quote.json();
    assert.equal(quoteData.quote.total,187.5);

    const tripBody={rider_name:"عميل اختبار",rider_phone:"01055555555",pickup:"المعادي",destination:"وسط البلد",passengers:2,bag_count:0,bag_type:"small",vehicle_type:"سيارة",distance_km:10,payment_method:"cash",return_trip:false,idempotency_key:"trip-key-123"};
    const first=await fetch(`${base}/api/trips`,{method:"POST",headers,body:JSON.stringify(tripBody)});
    assert.equal(first.status,201);
    const duplicate=await fetch(`${base}/api/trips`,{method:"POST",headers,body:JSON.stringify(tripBody)});
    assert.equal(duplicate.status,200);
  });
});

test("payment confirmation rejects duplicate confirmation", async()=>{
  await withApp(async({base})=>{
    const ownerToken=await login(base,"01000000001");
    const headers={"Authorization":`Bearer ${ownerToken}`,"Content-Type":"application/json"};
    const trip=await fetch(`${base}/api/trips`,{method:"POST",headers,body:JSON.stringify({rider_name:"عميل",rider_phone:"01066666666",pickup:"المعادي",destination:"وسط البلد",passengers:1,bag_count:0,bag_type:"small",vehicle_type:"سيارة",distance_km:10,payment_method:"cash",idempotency_key:"trip-key-456"})});
    const tripData=await trip.json();
    assert.equal(trip.status,201,JSON.stringify(tripData));
    const payment=await fetch(`${base}/api/trips/${tripData.id}/payments`,{method:"POST",headers,body:JSON.stringify({method:"cash",amount:tripData.fare.total,idempotency_key:"pay-key-456"})});
    assert.equal(payment.status,201);
    const paymentData=await payment.json();
    const confirm=await fetch(`${base}/api/payments/${paymentData.id}/confirm`,{method:"POST",headers});
    assert.equal(confirm.status,200);
    const duplicate=await fetch(`${base}/api/payments/${paymentData.id}/confirm`,{method:"POST",headers});
    assert.equal(duplicate.status,409);
  });
});
