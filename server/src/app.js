import crypto from "node:crypto";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { calculateFare, commissionSplit } from "./pricing.js";

const tripStatuses = ["new","employee_assigned","driver_assigned","arrived","ready","started","completed","cancelled"];

export function createApp(pool, { jwtSecret = process.env.JWT_SECRET || "development-only-change-me", corsOrigin = process.env.CORS_ORIGIN || "*" } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: corsOrigin === "*" ? true : corsOrigin.split(",").map(v => v.trim()) }));
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ ok: true, service: "rehla-api" });
  });

  function auth(req, res, next) {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: "Authentication required" });
    try {
      req.user = jwt.verify(token, jwtSecret);
      next();
    } catch {
      res.status(401).json({ error: "Invalid or expired token" });
    }
  }

  function role(...roles) {
    return (req, res, next) => {
      if (!roles.includes(req.user.role)) return res.status(403).json({ error: "Forbidden" });
      next();
    };
  }

  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const body = z.object({
        name: z.string().trim().min(2),
        phone: z.string().trim().min(7),
        password: z.string().min(8),
        role: z.enum(["owner","employee","driver","rider"]).default("rider")
      }).parse(req.body);
      if (body.role !== "rider" && body.role !== "owner") {
        return res.status(403).json({ error: "Employee and driver accounts require owner approval" });
      }
      if (body.role === "owner") return res.status(403).json({ error: "Owner account creation is disabled" });
      const existing = await pool.query("SELECT id FROM users WHERE phone=$1", [body.phone]);
      if (existing.rows.length) return res.status(409).json({ error: "Phone is already registered" });
      const id = crypto.randomUUID();
      const passwordHash = await bcrypt.hash(body.password, 12);
      await pool.query(
        "INSERT INTO users(id,name,phone,password_hash,role,active,approved) VALUES($1,$2,$3,$4,$5,true,true)",
        [id,body.name,body.phone,passwordHash,body.role]
      );
      res.status(201).json({ id, name: body.name, phone: body.phone, role: body.role });
    } catch (error) { next(error); }
  });

  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const body = z.object({ phone: z.string(), password: z.string() }).parse(req.body);
      const result = await pool.query("SELECT * FROM users WHERE phone=$1", [body.phone]);
      const user = result.rows[0];
      if (!user || !user.active || !user.approved) return res.status(401).json({ error: "Invalid account or inactive account" });
      if (!await bcrypt.compare(body.password, user.password_hash)) return res.status(401).json({ error: "Invalid credentials" });
      const token = jwt.sign({ sub:user.id, role:user.role, name:user.name }, jwtSecret, { expiresIn: process.env.JWT_EXPIRES_IN || "8h" });
      res.json({ token, user:{ id:user.id,name:user.name,phone:user.phone,role:user.role } });
    } catch (error) { next(error); }
  });

  app.get("/api/me", auth, async (req, res, next) => {
    try {
      const result = await pool.query("SELECT id,name,phone,role,active,approved,created_at FROM users WHERE id=$1",[req.user.sub]);
      res.json(result.rows[0] || null);
    } catch (error) { next(error); }
  });

  app.get("/api/vehicles", auth, async (_req, res, next) => {
    try {
      const result = await pool.query("SELECT * FROM vehicles WHERE status='available' ORDER BY type");
      res.json(result.rows);
    } catch (error) { next(error); }
  });

  app.post("/api/vehicles", auth, role("owner"), async (req, res, next) => {
    try {
      const body = z.object({
        type:z.string().min(2), model:z.string().min(1), plate:z.string().min(2),
        max_passengers:z.number().int().positive(), baggage_capacity:z.number().int().nonnegative(),
        start_price:z.number().nonnegative(), km_price:z.number().nonnegative(),
        extra_fees:z.number().nonnegative().default(0)
      }).parse(req.body);
      const id = crypto.randomUUID();
      await pool.query(
        "INSERT INTO vehicles(id,type,model,plate,max_passengers,baggage_capacity,start_price,km_price,extra_fees,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'available')",
        [id,body.type,body.model,body.plate,body.max_passengers,body.baggage_capacity,body.start_price,body.km_price,body.extra_fees]
      );
      res.status(201).json({ id, ...body });
    } catch (error) { next(error); }
  });

  app.post("/api/trips/quote", auth, role("owner","employee","rider"), async (req, res, next) => {
    try {
      const body = z.object({
        distance_km:z.number().positive(),
        vehicle_type:z.string(),
        bag_count:z.number().int().nonnegative().default(0),
        bag_type:z.enum(["small","medium","large"]).default("small"),
        return_trip:z.boolean().default(false),
        hold_minutes:z.number().int().min(0).max(120).default(0)
      }).parse(req.body);
      const result = await pool.query("SELECT * FROM vehicles WHERE type=$1 AND status='available' LIMIT 1",[body.vehicle_type]);
      if (!result.rows[0]) return res.status(404).json({ error:"Vehicle type not available" });
      const fare=calculateFare({distanceKm:body.distance_km,vehicle:result.rows[0],bagCount:body.bag_count,bagType:body.bag_type,returnTrip:body.return_trip,holdMinutes:body.hold_minutes});
      res.json({ quote:{...fare,currency:"EGP"}, vehicle:result.rows[0] });
    } catch (error) { next(error); }
  });

  app.post("/api/trips", auth, role("owner","employee","rider"), async (req, res, next) => {
    try {
      const body = z.object({
        rider_name:z.string().min(2),
        rider_phone:z.string().min(7),
        pickup:z.string().min(2),
        pickup_lat:z.number().optional(),
        pickup_lng:z.number().optional(),
        destination:z.string().min(2),
        destination_lat:z.number().optional(),
        destination_lng:z.number().optional(),
        passengers:z.number().int().positive(),
        bag_count:z.number().int().nonnegative().default(0),
        bag_type:z.enum(["small","medium","large"]).default("small"),
        vehicle_type:z.string(),
        distance_km:z.number().positive(),
        payment_method:z.enum(["cash","orange"]),
        return_trip:z.boolean().default(false),
        hold_minutes:z.number().int().min(0).max(120).default(0),
        idempotency_key:z.string().min(8).optional()
      }).parse(req.body);

      if (body.idempotency_key) {
        const duplicate=await pool.query("SELECT * FROM trips WHERE idempotency_key=$1",[body.idempotency_key]);
        if (duplicate.rows[0]) return res.status(200).json(duplicate.rows[0]);
      }
      const vehicleResult=await pool.query("SELECT * FROM vehicles WHERE type=$1 AND status='available' LIMIT 1",[body.vehicle_type]);
      const vehicle=vehicleResult.rows[0];
      if (!vehicle) return res.status(404).json({ error:"Vehicle type not available" });
      if (body.passengers > vehicle.max_passengers) return res.status(400).json({ error:"Passenger count exceeds vehicle capacity" });
      if (body.bag_count > vehicle.baggage_capacity) return res.status(400).json({ error:"Baggage count exceeds vehicle capacity" });
      const fare=calculateFare({distanceKm:body.distance_km,vehicle,bagCount:body.bag_count,bagType:body.bag_type,returnTrip:body.return_trip,holdMinutes:body.hold_minutes});
      const id=crypto.randomUUID();
      const tripNumber=`RH-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const riderId=req.user.role==="rider"?req.user.sub:null;
      await pool.query(
        `INSERT INTO trips(id,trip_number,rider_id,rider_name,rider_phone,pickup,pickup_lat,pickup_lng,destination,destination_lat,destination_lng,passengers,bag_count,bag_type,vehicle_type,vehicle_id,distance_km,fare,payment_method,status,return_trip,hold_minutes,waiting_fee,idempotency_key)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'new',$20,$21,$22,$23)`,
        [id,tripNumber,riderId,body.rider_name,body.rider_phone,body.pickup,body.pickup_lat||null,body.pickup_lng||null,body.destination,body.destination_lat||null,body.destination_lng||null,body.passengers,body.bag_count,body.bag_type,body.vehicle_type,vehicle.id,body.distance_km,fare.total,body.payment_method,body.return_trip,body.hold_minutes,fare.waitingFee,body.idempotency_key||null]
      );
      await pool.query("INSERT INTO trip_events(id,trip_id,actor_id,event_type,details) VALUES($1,$2,$3,'created',$4)",
        [crypto.randomUUID(),id,req.user.sub,JSON.stringify({fare})]);
      res.status(201).json({ id,trip_number:tripNumber,status:"new",fare,vehicle_id:vehicle.id });
    } catch (error) { next(error); }
  });

  app.get("/api/trips", auth, async (req,res,next)=>{
    try {
      let result;
      if (req.user.role==="rider") result=await pool.query("SELECT * FROM trips WHERE rider_id=$1 ORDER BY created_at DESC",[req.user.sub]);
      else if (req.user.role==="driver") result=await pool.query("SELECT * FROM trips WHERE driver_id=$1 ORDER BY created_at DESC",[req.user.sub]);
      else result=await pool.query("SELECT * FROM trips ORDER BY created_at DESC");
      res.json(result.rows);
    } catch(error){next(error);}
  });

  app.post("/api/trips/:id/status", auth, role("owner","employee","driver"), async (req,res,next)=>{
    try {
      const body=z.object({
        status:z.enum(["employee_assigned","driver_assigned","arrived","ready","started","completed","cancelled"]),
        reason:z.string().optional()
      }).parse(req.body);
      const tripResult=await pool.query("SELECT * FROM trips WHERE id=$1",[req.params.id]);
      const trip=tripResult.rows[0];
      if(!trip)return res.status(404).json({error:"Trip not found"});
      if(req.user.role==="driver"){
        if(trip.driver_id && trip.driver_id!==req.user.sub)return res.status(403).json({error:"This trip belongs to another driver"});
        if(body.status==="cancelled")return res.status(403).json({error:"Driver cannot cancel directly; an employee or owner must approve"});
        if(trip.status==="started"&&body.status!=="completed")return res.status(400).json({error:"Invalid trip state"});
      }
      const allowed={employee_assigned:["new"],driver_assigned:["employee_assigned","new"],arrived:["driver_assigned"],ready:["arrived"],started:["ready"],completed:["started"],cancelled:["new","employee_assigned","driver_assigned","arrived","ready","started"]};
      if(!allowed[body.status]?.includes(trip.status))return res.status(409).json({error:`Cannot move trip from ${trip.status} to ${body.status}`});
      const updates={started:"started_at=NOW()",completed:"ended_at=NOW()",cancelled:"cancelled_at=NOW()"};
      await pool.query(`UPDATE trips SET status=$1, updated_at=NOW()${updates[body.status]?","+updates[body.status]:body.status==="driver_assigned"? ", driver_id=$3":""} WHERE id=$2`,
        body.status==="driver_assigned"?[body.status,req.params.id,req.user.sub]:[body.status,req.params.id]);
      await pool.query("INSERT INTO trip_events(id,trip_id,actor_id,event_type,details) VALUES($1,$2,$3,$4,$5)",
        [crypto.randomUUID(),req.params.id,req.user.sub,body.status,JSON.stringify({reason:body.reason||null})]);
      if(body.status==="completed"){
        const fare=Number(trip.fare);
        const split=commissionSplit(fare);
        const employeeId=trip.employee_id||req.user.sub;
        await pool.query("INSERT INTO wallet_entries(id,user_id,trip_id,kind,amount,balance_after) VALUES($1,$2,$3,'commission',$4,0)",
          [crypto.randomUUID(),trip.driver_id||req.user.sub,trip.id,split.driver]);
        if(employeeId)await pool.query("INSERT INTO wallet_entries(id,user_id,trip_id,kind,amount,balance_after) VALUES($1,$2,$3,'commission',$4,0)",
          [crypto.randomUUID(),employeeId,trip.id,split.employee]);
        await pool.query("INSERT INTO wallet_entries(id,user_id,trip_id,kind,amount,balance_after) VALUES($1,$2,$3,'commission',$4,0)",
          [crypto.randomUUID(),"00000000-0000-0000-0000-000000000001",trip.id,split.owner]);
      }
      res.json({ id:req.params.id,status:body.status });
    } catch(error){next(error);}
  });

  app.post("/api/trips/:id/payments", auth, role("owner","employee","rider"), async (req,res,next)=>{
    try {
      const body=z.object({method:z.enum(["cash","orange"]),amount:z.number().positive(),reference:z.string().optional(),receipt_url:z.string().optional(),idempotency_key:z.string().min(8).optional()}).parse(req.body);
      if(body.method==="orange"&&(!body.reference||!body.receipt_url))return res.status(400).json({error:"Orange Cash requires reference and receipt"});
      if(body.idempotency_key){
        const duplicate=await pool.query("SELECT * FROM payments WHERE idempotency_key=$1",[body.idempotency_key]);
        if(duplicate.rows[0])return res.status(200).json(duplicate.rows[0]);
      }
      const trip=await pool.query("SELECT * FROM trips WHERE id=$1",[req.params.id]);
      if(!trip.rows[0])return res.status(404).json({error:"Trip not found"});
      if(Number(trip.rows[0].fare)!==body.amount)return res.status(400).json({error:"Payment amount differs from trip fare"});
      const id=crypto.randomUUID();
      await pool.query("INSERT INTO payments(id,trip_id,method,amount,reference,receipt_url,status,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,'pending',$7)",
        [id,req.params.id,body.method,body.amount,body.reference||null,body.receipt_url||null,body.idempotency_key||null]);
      res.status(201).json({id,status:"pending",trip_id:req.params.id});
    }catch(error){next(error);}
  });

  app.post("/api/payments/:id/confirm",auth,role("owner","employee"),async(req,res,next)=>{
    try {
      const existing=await pool.query("SELECT * FROM payments WHERE id=$1",[req.params.id]);
      const payment=existing.rows[0];
      if(!payment)return res.status(404).json({error:"Payment not found"});
      if(payment.status!=="pending")return res.status(409).json({error:"Payment was already processed"});
      await pool.query("UPDATE payments SET status='confirmed',confirmed_by=$1,confirmed_at=NOW() WHERE id=$2 AND status='pending'",[req.user.sub,req.params.id]);
      res.json({id:req.params.id,status:"confirmed",confirmed_by:req.user.sub});
    }catch(error){next(error);}
  });

  app.get("/api/admin/dashboard",auth,role("owner"),async(_req,res,next)=>{
    try {
      const [trips,activeDrivers,users,pendingPayments] = await Promise.all([
        pool.query("SELECT status,COUNT(*)::int count,COALESCE(SUM(fare),0) revenue FROM trips GROUP BY status"),
        pool.query("SELECT COUNT(*)::int count FROM users WHERE role='driver' AND active=true"),
        pool.query("SELECT role,COUNT(*)::int count FROM users GROUP BY role"),
        pool.query("SELECT COUNT(*)::int count FROM payments WHERE status='pending'")
      ]);
      res.json({trips:trips.rows,activeDrivers:activeDrivers.rows[0].count,users:users.rows,pendingPayments:pendingPayments.rows[0].count});
    }catch(error){next(error);}
  });

  app.use((error, _req, res, _next) => {
    if (error instanceof z.ZodError) return res.status(400).json({error:"Validation failed",issues:error.issues});
    if (error?.code === "23505") return res.status(409).json({error:"Duplicate value"});
    console.error(error);
    res.status(500).json({error:"Internal server error"});
  });
  return app;
}
